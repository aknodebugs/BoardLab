// Ehrliche Abdeckung: Jedes Hauptwort, jede Typnummer und jede Zahl mit Einheit aus dem Wunsch ist umgesetzt, angenommen
// oder offen – nichts verschwindet still. coverage() in requirements.ts zählt die erkannten Funktionen; hier steht, was der
// Parser gar nicht verbraucht hat. Zu jedem offenen Punkt gehört der Weg, ihn von Hand zu bauen.
import { controllerInText, coverage, LIMITS, loadLimit, parseRequirements, type Coverage, type Requirements } from './requirements'
import { VNH5019 } from './bridge'
import { SENSE_MAX_A } from './sense'
import { DRV8871 } from './modules'
import { controllerById, findController } from './controllers'
import type { DesignPlan } from './plan'
import { builtFacts, relayPlanned } from './built'
import { DEVICES, handFor, openFromAnswers, wantsFromAnswers } from './questions'
import type { Board } from '../model'

export type WishState = 'umgesetzt' | 'angenommen' | 'offen'
export interface WishItem { what: string; state: WishState; why?: string; hand?: string; /** gehört zu keinem Baustein: Pflichtfrage */ unknown?: boolean; /** nur ein Wort, das niemand ausgewertet hat – oft Ort oder Zweck */ word?: boolean }
interface Ctx { t: string; req: Requirements; plan: DesignPlan; board?: Board; answers: ReadonlyMap<string, string> }
type Verdict = Omit<WishItem, 'what'>
interface Concept { re: RegExp; what: string; /** ohne diesen Punkt fehlt der Zweck der Platine: Pflichtfrage */ unknown?: boolean; check: (c: Ctx) => Verdict | undefined }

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

const CONCEPTS: Concept[] = [
  { re: /(?:befestigungs|montage|schraub)l[oö]ch\w*|(?:befestigungs)?bohrung\w*|\bm[2-5]\b(?:[- ]?(?:löcher|loch|schrauben?|bohrung\w*))?/g, what: 'Befestigungslöcher', check: c => onBoard(c.board).holes >= (c.req.board.holes?.n || 2) ? yes(`${onBoard(c.board).holes} auf der Platine`) : open(c.board ? `auf der Platine sind ${onBoard(c.board).holes || 'keine'}` : 'nach dem Bau prüfen', 'add_hole mit size "M3" und corners 4 (Abstand der Lochmitten vom Rand in mm).') },
  { re: /(?:prüf|test|mess)punkt\w*|test[- ]?points?/g, what: 'Prüfpunkte', check: c => onBoard(c.board).testPoints ? yes(`${onBoard(c.board).testPoints} gesetzt`) : open('noch nicht gesetzt', 'Nach dem Bau add_test_point für jede Versorgung, GND und wichtige Signale.') },
  { re: /beschriftung\w*|beschriftet\w*|aufdruck\w*|\blogo\b|version\s*\d+(?:[.,]\d+)?/g, what: 'Beschriftung', check: c => onBoard(c.board).texts ? taken('Texte sind auf der Platine – Wortlaut prüfen') : open('noch kein Text auf der Platine', 'Im BoardLab-Fenster Text auf die Lage F.SilkS setzen.') },
  { re: /tiefentlad\w*|unterspannungsabschalt\w*|schutzschaltung\w*|zellenschutz\w*|\bbms\b|dw01\w*/g, what: 'Tiefentladeschutz', check: c => has(c, 'bat_guard') ? yes('Zellenschutz DW01A') : open('kein Zellenschutz im Plan', 'Zelle mit eingebauter Schutzschaltung verwenden.') },
  { re: /strom-?mess\w*|strom\s+messen|\bina\d{3}\w*|energiemess\w*|leistungsmess\w*|stromsensor\w*/g, what: 'Strommessung', check: c => has(c, 'isense') ? yes('Messwiderstand und Messbaustein in der Versorgung') : open('nicht vorgesehen (nur bei Versorgung über die Klemme)', 'INA219 mit Messwiderstand in die Plusleitung setzen und an SDA/SCL legen, oder ein fertiges INA219-Modul am I²C-Stecker verwenden.') },
  { re: /\bpotis?\b|potentiometer\w*|potenziometer\w*|drehregler\w*|drehknopf\w*/g, what: 'Potentiometer', check: () => open('Analogeingang dafür fehlt im Baukasten', 'Poti (10 kΩ) zwischen 3,3 V und GND, Schleifer mit 100 nF an einen freien ADC-Pin. ' + PART) },
  { re: /\b(?:mikro|modellbau)?-?servos?\b|servomotor\w*/g, what: 'Servo-Anschlüsse', check: () => open('fehlen im Baukasten', 'Je Servo eine 3-polige Stiftleiste (Signal, 5 V, GND) und ausreichend 5-V-Strom vorsehen. ' + PART) },
  { re: /usb-?\s?hub\w*/g, what: 'USB-Hub', unknown: true, check: () => open('Hub-Baustein fehlt im Baukasten', 'Hub-IC (z. B. USB2514B) mit Quarz und Buchsen nach Datenblatt setzen, Datenleitungen als Paar (set_net_rules). ' + PART) },
  { re: /\buhr\b|uhrzeit\w*|echtzeituhr\w*|\brtc\b|ds3231|zeitstempel\w*/g, what: 'Uhrzeit', check: c => c.answers.has('anzeige.uhrzeit') && (has(c, 'i2c') || c.req.features.includes('wifi')) || c.req.features.includes('wifi') ? taken('aus dem Netz über WLAN oder Uhrenmodul am I²C-Stecker (Firmware)') : has(c, 'i2c') ? taken('Uhrenmodul am I²C-Stecker') : open('keine Zeitquelle eingeplant', 'Uhrenmodul (DS3231) am I²C-Stecker oder Zeit über WLAN.') },
  { re: /wecker\w*|alarm\w*|piepser\w*|piezo\w*/g, what: 'Signalton', check: c => has(c, 'lowside', 'highside') ? taken('Summer an einem Lastausgang') : open('kein Ausgang für einen Signalgeber', 'place_block "lowside" und einen aktiven Summer anschließen.') },
  { re: /hutschiene\w*/g, what: 'Hutschiene', check: () => open('Halter und Gehäusemaß sind nicht ausgelegt', 'Platinenmaß an das Hutschienengehäuse anpassen (set_outline), Klemmen an die langen Kanten.') },
  { re: /wasserdicht\w*|wetterfest\w*|\bip\s?[56]\d\b|im freien|draußen|außenbereich\w*|outdoor/g, what: 'Einsatz draußen', check: () => open('Feuchteschutz ist Sache des Gehäuses', 'Dichtes Gehäuse und Schutzlack vorsehen, Temperaturbereich der Bauteile prüfen.') },
  { re: /(?:potential|potenzial)frei\w*|galvanisch\w*\s+getrennt\w*|galvanische\s+trennung/g, what: 'Galvanische Trennung', check: c => has(c, 'relay') ? yes('Relaiskontakte auf der Platine') : c.req.extras?.includes('inputs') ? taken('nur die Eingänge haben Optokoppler – Abstände auf der Platine prüfen') : open('nicht vorgesehen', 'Ausgänge über externe Relais trennen; Bus: isolierten Transceiver setzen. ' + PART) },
  { re: /drehzahl\w*/g, what: 'Drehzahl', check: c => c.req.features.includes('motor') || c.req.pwm ? taken('über PWM in der Firmware') : has(c, 'signal') ? yes('Signaleingang') : open('kein Eingang und kein Ausgang dafür', 'Signaleingang ergänzen (suggest_design, pick "signal").') },
  { re: /\bfliegen\b|flugfähig\w*|\bfliegt\b/g, what: 'Flugfähigkeit', check: () => open('Schub, Gewicht und Regelung kann BoardLab nicht nachweisen', 'Schub der Motoren gegen Gesamtgewicht rechnen (Richtwert: mindestens doppelter Schub), Firmware mit Lageregelung verwenden.') },
  { re: /\bservice-?life|laufzeit\w*|(?:\d+|ein(?:e|en)?|zwei|drei|halbes?)\s+(?:jahre?n?|monate?n?|wochen?|tage?n?)\b(?:\s+(?:laufen|halten|durchhalten|betrieb))?/g, what: 'Laufzeit', check: () => taken('nur geschätzt (runtime), am Muster messen') },
  { re: /garagentor\w*|torantrieb\w*|toröffner\w*|rolll?ad\w*|jalousie\w*|markise\w*|türöffner\w*|haustür\w*/g, what: 'Antrieb ansteuern', check: c => has(c, 'relay') ? yes('über Relaiskontakt') : has(c, 'lowside', 'highside') ? yes('über Lastausgänge') : open('kein Ausgang eingeplant', 'place_block "lowside" ergänzen und ein externes Relais anschließen.') },
  { re: /bodenfeuchte\w*/g, what: 'Bodenfeuchtefühler', check: c => has(c, 'i2c') ? taken('Fühler mit I²C am gemeinsamen Stecker') : open('kein Anschluss eingeplant', 'I²C-Fühler: place_block "i2c"; analoge Fühler: ADC-Pin mit 1 kΩ und 100 nF.') },
  { re: /drohnen?\b|quad(?:ro)?copter\w*/g, what: 'Drohne: Motoren', check: c => has(c, 'motor', 'motor_1', 'motor_hv', 'motor_big', 'motor_ls') ? yes('Motorstufe') : open('keine Motorstufe im Plan', 'place_block "lowside" je Bürstenmotor oder Stiftleiste für fertige ESC.') },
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
const num = (s: string) => parseFloat(s.replace(',', '.'))
const near = (a: number | undefined, b: number, tol = 0.02) => a !== undefined && Math.abs(a - b) <= Math.max(1e-6, Math.abs(b) * tol)
const EIN: Record<string, number> = { ein: 1, eine: 1, einen: 1, zwei: 2, drei: 3, vier: 4, fünf: 5, sechs: 6, sieben: 7, acht: 8, neun: 9, zehn: 10 }

/** Zahl mit Einheit: gehört sie zu einem Wert der Anforderungen? */
function numberState(v: number, unit: string, around: string, c: Ctx): Verdict {
  const r = c.req, u = unit.toLowerCase(), p = r.power, nom = p.source === 'usb' ? 5 : p.source === 'battery' ? 3.7 : (p.vMin + p.vMax) / 2
  const HAND = 'Wert prüfen und Bauteil oder Regel von Hand anpassen (set_part_fields, set_net_rules).'
  if (/^(?:v|volt)$/.test(u)) {
    if (v > 60) return open('Netz- und Hochspannung kommt nicht auf die Platine', 'Fertige, geprüfte Geräte außerhalb verwenden; Anschluss durch eine Elektrofachkraft.')
    if (v >= p.vMin * 0.98 && v <= p.vMax * 1.02 || near(nom, v, 0.03)) return yes('Eingangsspannung')
    if (r.rails.some(x => near(x, v, 0.02))) return yes('Versorgungsschiene')
    if (near(r.motorVoltage, v)) return c.plan.blocks.some(b => /^motor/.test(b.block.id)) ? yes('Motorspannung') : open('kein passender Motortreiber im Plan', 'Fertiges Motortreiber-Modul außen anschließen.')
    if (near(r.loadVoltage, v)) return taken('Lastspannung – siehe Hinweise')
    return open('keiner Versorgung zugeordnet', HAND)
  }
  if (/^(?:m?a|amp\w*|milliampere)$/.test(u)) {
    const a = /^m/.test(u) ? v / 1000 : v
    if (near(r.loadCurrentWish, a) && !near(r.loadCurrent, a)) return open(`gebaut für höchstens ${String(r.loadCurrent ?? 0.5).replace('.', ',')} A`, 'Last über externes Schütz oder Leistungsmodul schalten.')
    if (near(r.loadCurrent, a) && r.features.includes('load')) return a <= loadLimit(r) ? yes('Strom je Lastausgang') : open('mehr, als der Lastschalter im Baukasten schafft', 'Last über externes Schütz oder Leistungsmodul schalten.')
    if (near(r.relayAmps, a)) return yes('Strom je Relaiskontakt')
    if (near(r.motorCurrent, a)) return a <= (r.motorDrive === 'single' ? LIMITS.brushedA : has(c, 'motor_big') ? VNH5019.amps : has(c, 'motor_hv') ? DRV8871.peak : LIMITS.drv8833A) && r.features.includes('motor') ? yes('Motorstrom') : open('über der Grenze des Motortreibers', 'Fertiges Motortreiber-Modul außen anschließen.')
    if (near(r.railCurrent, a)) return a <= LIMITS.railA ? yes('Strom der Schiene') : open(`Regler schafft ${LIMITS.railA} A`, handFor(''))
    if (r.railCurrent && a > r.railCurrent && r.mcu === 'none') return open(`gebaut für höchstens ${String(r.railCurrent).replace('.', ',')} A`, 'Regler durch einen stärkeren ersetzen, Leiterbahnen und Klemme anpassen.')
    if (near(r.pixelCurrent, a) && has(c, 'ledstrip')) return yes('Strom des LED-Streifens')
    if (near(r.senseCurrent, a) && r.extras?.includes('isense')) return a <= SENSE_MAX_A ? yes('Strom durch die Messung') : open(`der Messwiderstand trägt ${SENSE_MAX_A} A`, 'Kleineren Messwiderstand mit mehr Leistung und stärkere Klemmen von Hand einsetzen.')
    if (/sicherung|fuse|ladestrom|netzteil|versorgung/.test(around)) return taken('Angabe zur Versorgung – mit net_currents vergleichen')
    return open('keinem Ausgang und keiner Schiene zugeordnet', HAND)
  }
  if (/^(?:m?w|watt|kw)$/.test(u)) return r.features.includes('load') && r.loadCurrent && near(v / nom, r.loadCurrent, 0.15) ? yes('in Strom je Ausgang umgerechnet') : open('Leistung ist nirgends nachgewiesen', 'Strom = Leistung / Spannung rechnen und mit set_net_rules eintragen.')
  if (/^(?:mm|cm)$/.test(u)) { const mm = u === 'cm' ? v * 10 : v; return near(r.board.w, mm) || near(r.board.h, mm) ? yes('Platinenmaß') : open('Maß nicht verwendet', 'set_outline oder Lage von Hand.') }
  if (/^(?:m|meter)$/.test(u)) return open('Leitungslänge ist nicht berücksichtigt', 'Bei langen Leitungen Busschutz und Spannungsabfall prüfen (calc_trace).')
  if (/^(?:mah|ah)$/.test(u)) return taken('Akkukapazität – nur für die Laufzeitschätzung')
  if (/^(?:°c|grad)$/.test(u)) return open('Temperaturbereich wird nicht nachgewiesen', 'Temperaturbereich der Bauteile im Datenblatt prüfen, Wärmerechnung im BoardLab-Fenster.')
  if (/^(?:hz|khz|mhz|ghz)$/.test(u)) return r.extras?.includes('signal') ? taken('Signaleingang – Grenzfrequenz siehe Entscheidungen') : r.pwm ? taken('PWM-Frequenz stellt die Firmware ein') : open('Frequenz keiner Funktion zugeordnet', handFor(''))
  if (/^(?:s|sek\w*|min\w*|h|std|stunden?|tage?n?|wochen?|monate?n?|jahre?n?)$/.test(u)) return taken('Zeitangabe – Sache der Firmware bzw. der Laufzeitschätzung')
  if (/^(?:ohm|ω)$/.test(u)) return open('Widerstandswert nicht verwendet', 'Bauteilwert mit set_part_fields setzen.')
  return open('Angabe nicht verwendet', HAND)
}
const UNIT = /(?<![a-wyzäöüß\d.,-]|[a-zäöüß]x)(-?\d+(?:[.,]\d+)?)\s*-?\s*(volt|v|milliampere|ampere|amps?|mah|ah|ma|a|watt|mw|kw|w|mm|cm|meter|m|°c|grad|khz|mhz|ghz|hz|ohm|Ω|sekunden?|sek|minuten?|min|stunden?|std|h|tagen?|tage?|wochen?|monaten?|monate?|jahren?|jahre?)(?![\wäöüß°])/gi
const COUNTED = /(?<![\wäöüß.,-])(\d{1,3}|zwei|drei|vier|fünf|sechs|sieben|acht|neun|zehn)\s*x?\s+([A-Za-zÄÖÜäöüß][\wÄÖÜäöüß-]{2,})/g
const TYPE = /(?<![\w-])([A-Z]{2,}[A-Z0-9]*-?\d{2,}[A-Z0-9-]*)(?![\w-])/g

const CORE = /^(?:usb(?:-?c)?|i2c|spi|uart|can|rs-?485|wlan|wifi|ble|gnd|pwm|tvs|m[2-6]|ip\d\d)$/i
/** Versteht der Parser das Wort (Funktion, Ergänzung, „fehlt im Baukasten") oder eine Geräteart? Dann zählt coverage() es schon. */
function known(word: string): boolean {
  const p = parseRequirements('2 ' + word)
  return p.req.features.length > 0 || !!p.req.extras?.length || !!p.req.missing?.length || p.known.some(k => !/^(?:name|features)$/.test(k)) || !!controllerInText(word) || !!findController(word.toLowerCase())
}

/** Alles aus dem Wunsch, was coverage() nicht zählt: Zahlen, Typnummern, Begriffe, unbekannte Hauptwörter */
export function wishItems(text: string, req: Requirements, plan: DesignPlan, answers: ReadonlyMap<string, string> = new Map(), board?: Board): WishItem[] {
  const c: Ctx = { t: text.toLowerCase(), req, plan, answers, ...(board ? { board } : {}) }, out: WishItem[] = [], taken2: [number, number][] = []
  const add = (i: WishItem) => { if (!out.some(x => x.what === i.what)) out.push(i) }
  const free = (a: number, b: number) => !taken2.some(([x, y]) => a < y && b > x)
  // „ohne Poti", „kein Servo": nicht gewünscht
  const negated = (a: number) => /(?:ohne|kein\w*|nicht|statt)\s+(?:[\wäöüß-]+\s+)?$/.test(c.t.slice(Math.max(0, a - 26), a))
  const mixed = /[a-zäöüß,]\s+[A-ZÄÖÜ][a-zäöüß]{2,}/.test(text)
  for (const k of CONCEPTS) for (const m of c.t.matchAll(k.re)) {
    const a = m.index!, b = a + m[0].length
    if (!free(a, b)) continue
    taken2.push([a, b])
    if (negated(a)) continue
    const v = k.check(c)
    if (v) add({ what: k.what, ...v, ...(k.unknown && v.state === 'offen' ? { unknown: true } : {}) })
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
    add({ what: m[0].trim(), ...numberState(num(m[1]), m[2], c.t.slice(Math.max(0, a - 25), b + 25), c) })
  }
  for (const m of text.matchAll(TYPE)) {
    const a = m.index!, b = a + m[0].length
    if (!free(a, b) || CORE.test(m[1])) continue
    taken2.push([a, b])
    const id = controllerInText(m[1]), w = m[1].toLowerCase().replace(/[^a-z0-9]/g, '')
    if (/^ESP-?\d+$/.test(m[1]) && req.mcu.startsWith('esp')) continue   // „ESP32" ohne Variante zählt coverage() als Mikrocontroller
    if (id) { if (id !== req.mcu && !req.mcuWish) add({ what: m[1], ...open(`gebaut wird ${controllerById(req.mcu)?.short ?? 'ohne Mikrocontroller'}`, 'Controller über answers entscheiden.') }); continue }
    const inPlan = plan.blocks.some(x => x.block.parts.some(p => (p.value + p.symbol).toLowerCase().replace(/[^a-z0-9]/g, '').includes(w)))
    if (inPlan) add({ what: m[1], ...yes('im Plan') })
    else if (/^(?:BM[EP]|SHT|MPU|LSM|ICM|QMI|SSD13|SH11|PN532|DS3231|VL53|TSL|VEML|INA)/i.test(m[1])) add({ what: m[1], ...(has(c, 'i2c') ? taken('als Modul am I²C-Stecker, nicht auf der Platine') : open('nicht auf der Platine und kein I²C-Stecker eingeplant', `place_block "i2c" für ein Modul, oder das IC setzen: ${PART}`)) })
    else if (!known(m[1])) add({ what: m[1], ...open('kein Baustein dafür', PART), unknown: true })
  }
  for (const m of text.matchAll(COUNTED)) {
    const n = EIN[m[1].toLowerCase()] ?? Number(m[1]), w = m[2], a = m.index!, b = a + m[0].length
    if (/^(?:plus|minus|masse)$/i.test(w) && /^[- ]?schalt/i.test(text.slice(b))) continue // „4 Plus schaltende Ausgänge" zählt coverage() als Lastausgänge
    if (!free(a, b) || (/^[a-zäöü]/.test(w) && (mixed || ADJ.test(w))) || LOWER_SKIP.test(w.toLowerCase()) || FILLER.has(w.toLowerCase()) || known(w) || DEVICES.some(d => d.re.test(w.toLowerCase())) || /^(?:lagen?|layer|zellen?|platinen?|kan[aä]l)/i.test(w)) continue
    taken2.push([a, b]); add({ what: `${n} ${w}`, ...open('keinem Baustein zugeordnet', PART), unknown: true })
  }
  // unbekannte Hauptwörter: groß geschrieben – oder, wenn der ganze Text klein geschrieben ist, hinter Artikel, „mit", „für", „und"
  const words = mixed ? [...text.matchAll(/(?<![\wäöüß-])([A-ZÄÖÜ][a-zäöüß]{3,}(?:-[A-Za-zÄÖÜäöüß]+)*)/g)] : [...text.matchAll(/(?:\b(?:eine?[mnr]?|nem|ner|nen|ne|mit|und|für|plus|samt)\s+|,\s*)([a-zäöüß]{4,}(?:-[a-zäöüß]+)*)/gi)]
  for (const m of words) {
    const w = m[1], a = m.index! + m[0].length - w.length, l = w.toLowerCase()
    if (!free(a, a + w.length) || (/^[a-zäöü]/.test(w) && ADJ.test(w)) || LOWER_SKIP.test(l) || FILLER.has(l) || ['en', 'n', 's', 'e', 'er', 'es'].some(x => l.endsWith(x) && FILLER.has(l.slice(0, -x.length))) || l.split('-').every(x => FILLER.has(x)) || negated(a) || DEVICES.some(d => d.re.test(l)) || known(w)) continue
    // Satzanfang und Verben am Ende („bauen", „erstellen") sind keine Bauteile
    if (/(?:ieren|eln|ern|chen|sten|llen|uen|gen|den|ten|fen|ßen|sen|nen|men|ig|lich|bar|isch|end|bst)$/.test(l) && (!mixed || a === 0 || /[.!?]\s*$/.test(text.slice(0, a)))) continue
    if (mixed && (a === 0 || /[.!?]\s*$/.test(text.slice(0, a))) && !/\b(?:mit|für|und)\b/i.test(text.slice(a + w.length, a + w.length + 6))) continue
    add({ what: w, ...open('nicht ausgewertet', 'Den Nutzer fragen, ob das auf die Platine gehört.'), word: true })
  }
  return out
}

/** Abdeckung des ganzen Auftrags: erkannte Funktionen, der Rest des Satzes und was Antworten offenlassen */
export interface FullCoverage extends Coverage {
  /** übernommen, aber nur angenommen */
  assumed: string[]
  /** Wörter aus dem Wunsch, die BoardLab nicht ausgewertet hat (Ort, Zweck – oder etwas Vergessenes) */
  unread: string[]
  /** offene Punkte mit dem Weg von Hand */
  by_hand: { what: string; how: string }[]
}
export function fullCoverage(req: Requirements, plan: DesignPlan, dropped: string[] = [], answers: ReadonlyMap<string, string> = new Map(), board?: Board, /** Wunschmaß behalten, aber die Bauteile passen nicht: Begründung */ tight = ''): FullCoverage {
  const base = coverage(req, plan.blocks.map(b => b.block.id), dropped), items = wishItems(req.summary, req, plan, answers, board)
  const done = [...base.done], open = [...base.open], assumed: string[] = []
  const hand: { what: string; how: string }[] = base.open.map(o => { const what = o.replace(/\s*\(.*$/, ''); return { what, how: /^Mikrocontroller/.test(what) ? 'Mit new_project beginnen und den Controller aus der vollen Bibliothek mit schematic_apply setzen (Beschaltung nach Datenblatt).' : /^Sensor/.test(what) ? 'place_block "i2c" für ein Fühlermodul oder suggest_design mit pick ["i2c"].' : handFor(what) } })
  for (const i of items) {
    if (i.word) continue
    const line = i.why ? `${i.what} (${i.why})` : i.what
    if (i.state === 'umgesetzt') { if (!done.includes(line)) done.push(line) } else if (i.state === 'angenommen') assumed.push(line)
    else if (!open.some(o => o.startsWith(i.what))) { open.push(line); hand.push({ what: i.what, how: i.hand ?? PART }) }
  }
  for (const o of openFromAnswers(answers)) if (!open.some(x => x.startsWith(o.what) || o.what.startsWith(x.replace(/\s*\(.*$/, '')))) { open.push(`${o.what} (laut Antwort gewünscht, nicht automatisch gebaut)`); hand.push({ what: o.what, how: o.hand }) }
  // Antworten, die ein Relais verlangen: Ein Lastausgang schaltet nur Spannung, ein potentialfreier Kontakt ist er nicht
  const relay = wantsFromAnswers(answers).find(w => w.key === 'relay'), relays = relay ? board ? builtFacts(board).relay : relayPlanned(plan.blocks) : 0
  if (relay && relays < relay.n!) {
    open.push(`Relais mit potentialfreiem Kontakt (${relays} von ${relay.n}; der Lastausgang schaltet nur die Versorgungsspannung nach Masse)`)
    hand.push({ what: 'Relais mit potentialfreiem Kontakt', how: `Kleinrelais mit einer Spule für die Eingangsspannung außen an die Klemme des Lastausgangs anschließen, seinen Kontakt an den Tastereingang. Den Lastausgang nie direkt an einen fremden Tastereingang legen. Oder das Relais auf die Platine setzen: ${PART}` })
  }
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
    done, open, assumed, unread: items.filter(i => i.word).map(i => i.what), by_hand: hand, covered: done.length, total, complete: open.length === 0,
    text: `Auftrag abgedeckt: ${done.length} von ${total}` + (assumed.length ? `, ${assumed.length} angenommen` : '') + (open.length ? ` – nicht umgesetzt: ${open.join('; ')}` : '')
  }
}
