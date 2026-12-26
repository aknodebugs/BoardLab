// Nachträge zum fertigen Entwurf: Was der Nutzer ändern will („noch zwei Taster", „doch 24 V", „ohne Status-LED"),
// wird fest nach Regeln in die Anforderungen eingearbeitet. Der Nachtrag wird in Satzteile zerlegt; jeder Teil bekommt eine
// Wirkung: wegnehmen („ohne/kein/weg/entfernen/brauch ich nicht"), dazuzählen („noch/zusätzlich/weitere/dazu"), abziehen
// („weniger"), festsetzen („nur noch zwei"), begrenzen („höchstens 3") oder setzen (alles andere). Teile ohne eigenes
// Stichwort erben die Wirkung ihres Nachbarn („ohne LEDs und Relais", „LEDs und Relais brauch ich nicht") – nur, wo sie
// gemeint sein kann (assignModes, inheritedIsPositive). Ein „nicht" verneint nur, was es meint (scopeNicht).
// „X statt Y" und „kein Y sondern X" nehmen Y weg und setzen X.
// Spannungen und Maße ändern Versorgung und Platine nur, wenn der Satzteil davon spricht – „noch ein Relais für 12 V"
// meint das Relais, nicht das Netzteil.
// Versteht der Parser nichts, darf ein Sprachmodell den Nachtrag deuten – die Deutung bestätigt der Nutzer (diffRequirements).
import { IO_IDS, IO_MAX, type IoId } from './io'
import {
  applyAnswer, BUTTON_MAX, coerceRequirements, EXTRAS, INPUT_MAX, LIION_FULL, normalizeRequirements, parseRequirements, REQUIREMENTS_SCHEMA,
  type Extra, type Feature, type Requirements
} from './requirements'
import { takeMotorAmps } from './requirements'
import { controllerShort, isAvailable } from './controllers'

type CountKey = 'led' | 'load' | 'motor' | 'input' | 'button' | 'pixel' | IoCount
type IoCount = Exclude<IoId, 'estop'>
const IO_COUNTS = IO_IDS.filter((id): id is IoCount => id !== 'estop')
const io = <T,>(f: (id: IoCount) => T) => Object.fromEntries(IO_COUNTS.map(id => [id, f(id)])) as Record<IoCount, T>
const COUNT_KEYS: CountKey[] = ['led', 'load', 'motor', 'input', 'button', ...IO_COUNTS]
const COUNT_FEATURE: Record<CountKey, Feature | Extra> = { led: 'led', load: 'load', motor: 'motor', input: 'inputs', button: 'button', pixel: 'pixel', ...io(id => id) }
const COUNT_MAX: Record<CountKey, number> = { led: 16, load: 16, motor: 16, input: INPUT_MAX, button: BUTTON_MAX, pixel: 2000, ...io(id => IO_MAX[id]) }

export const FEATURE_NAMES: Record<Feature, string> = { wifi: 'WLAN', 'usb-serial': 'USB-Seriell-Wandler', can: 'CAN-Bus', rs485: 'RS-485', i2c: 'I²C-Anschluss', motor: 'Motortreiber', led: 'Status-LEDs', load: 'Lastausgänge', lipo: 'Akku-Laden', crystal: 'Uhrenquarz' }
export const EXTRA_NAMES: Record<Extra, string> = { ana_in: 'Analogeingänge', ntc_in: 'NTC-Eingänge', fan4: '4-polige Lüfter', encoder: 'Drehgeber', stepper: 'Schrittmotoren', estop: 'Not-Aus', isense: 'Strommessung', rfid: 'RFID-/NFC-Anschluss', protect: 'Eingangsschutz', vsense: 'Spannungsmessung', pwrled: 'Betriebs-LED', button: 'Taster', signal: 'Signaleingang', preamp: 'Vorverstärker', sma: 'SMA-Buchse', inputs: 'Optokoppler-Eingänge', busprotect: 'Busschutz', env: 'Klimasensor', imu: 'Lagesensor', oled: 'OLED-Anschluss', sd: 'SD-Karte', pixel: 'Ausgang für adressierbare LEDs' }

// ---------- Stichwörter ----------

/**
 * Wortgrenzen, die auch an Umlauten gelten (\b kennt ä, ö, ü, ß nicht als Buchstaben: „\bänder" träfe nie). Ebenso zählt
 * „\w*" im Stichwort Umlaute mit – sonst träfe „hinzu\w*" nie „hinzufügen" (das „ü" stünde vor der Wortgrenze).
 */
const words = (alts: string, flags = 'i') => new RegExp(`(?<![\\wäöüß])(?:${alts.replace(/\\w(?=[*+])/g, '[\\wäöüß]')})(?![\\wäöüß])`, flags)

/**
 * Verneinung – vor dem Gemeinten („ohne LEDs", „entferne die Relais") oder danach („Relais brauch ich nicht", „LEDs weg").
 * Ein „nicht" mitten im Satz verneint nur, was es meint (scopeNicht); das englische „no" nur am Anfang („no LEDs", aber
 * „Relais mit NO-Kontakt" nicht).
 */
const NEG_ALTS = 'ohne|kein(?:e[nrms]?)?|without|(?<=^\\s*)no(?=\\s+[\\wäöüß])|nicht(?!\\s+(?:nur|mehr\\s+als|so\\s+viele?|zu\\s+viele?)(?![\\wäöüß]))|entfern\\w*|streich\\w*|lösch\\w*|weglass\\w*|wegnehm\\w*|wegmach\\w*|wegfall\\w*|(?:he)?raus(?:nehm|nimm|genommen|mach|gemacht|werf|wirf|geworfen|lass|gelassen)\\w*|(?:he)?raus|weg|unnötig\\w*|überflüssig\\w*|verzicht\\w*|entfällt|entfallen|remove'
const NEG = words(NEG_ALTS), NEG_G = words(NEG_ALTS, 'gi')
const NUM_WORDS: Record<string, number> = { ein: 1, eins: 1, eine: 1, einen: 1, einem: 1, zwei: 2, zwo: 2, drei: 3, vier: 4, fünf: 5, sechs: 6, sieben: 7, acht: 8, neun: 9, zehn: 10, elf: 11, zwölf: 12, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, eight: 8 }
const NUM_ALTS = Object.keys(NUM_WORDS).join('|')
/** Einheit hinter einer Zahl („2 A", „5 V", „100 mA", „2,5 A", „80 %"): dann ist die Zahl ein Wert und keine Anzahl. */
const UNIT = '(?:[.,]\\d+)?\\s*-?\\s*(?:m?a|amp(?:ere|s)?|m?v|volt|k?w|watt|mm|cm|m|k?hz|mhz|ghz|%|°c?|grad|prozent|ohm|k?Ω|m?ah|m?s|sek(?:unden?)?|min|h|std|kg|g|bar)(?![a-zäöüß])'
/** Wert mit Einheit („5 A", „1,5 A", „100 mA") */
const QTY = `\\d+${UNIT}`
/** direkt dahinter eine Anzahl („nur 2", „höchstens drei", „nur noch eine") – kein Wert mit Einheit („maximal 2 A", „nur 5 V") */
const BEFORE_NUM = `(?=\\s+(?:noch\\s+)?(?:\\d+|${NUM_ALTS})(?![\\wäöüß])(?!${UNIT}))`
/** „nur noch zwei", „nur 2": die Zahl ist die neue Anzahl, nicht die zusätzliche. Ein bloßes „nur" („nur für die Pumpen",
 *  „nur zur Sicherheit noch eine LED") legt nichts fest. */
const ONLY = new RegExp(`(?<![\\wäöüß])(?:(?:nur|bloß|bloss|lediglich|only|just)\\s+noch|(?:nur|bloß|bloss|lediglich|only|just)${BEFORE_NUM})(?![\\wäöüß])`, 'i')
/** „nur Taster", „dann bloß CAN": ein „nur" vorn im Satzteil, ohne Zahl dahinter (s. assignModes) */
const ONLY_LEAD = /^\s*(?:(?:dann|also|bitte|doch|eben|halt|lieber)\s+)*(?:nur|bloß|bloss|lediglich|only|just)\s+(?!(?:noch|für|fürs|zur|zum|zu|an|am|als|bei|beim|im|in|um|mit|wenn|falls|weil|da|so|for|to|if|when|as|with)(?![\wäöüß]))[\wäöüß]/i
/** „höchstens 3", „maximal 2", „weniger als 3": eine Obergrenze – sie nimmt weg, fügt aber nichts Vorhandenem hinzu. */
const CAP = new RegExp(`(?<![\\wäöüß])(?:höchstens|maximal|max\\.?|nicht\\s+mehr\\s+als|weniger\\s+als|at\\s+most|no\\s+more\\s+than|less\\s+than|fewer\\s+than)${BEFORE_NUM}`, 'i')
/** „mindestens 3", „mehr als 2": eine Untergrenze – sie fügt hinzu, nimmt aber nichts weg. */
const MIN = new RegExp(`(?<![\\wäöüß])(?:mindestens|wenigstens|mehr\\s+als|at\\s+least|more\\s+than)${BEFORE_NUM}`, 'i')
/** „weniger als 3" heißt höchstens 2, „mehr als 2" mindestens 3 */
const BELOW = /(?<![\wäöüß])(?:weniger|less|fewer)\s+(?:als|than)(?![\wäöüß])/i, ABOVE = /(?<![\wäöüß])(?:mehr|more)\s+(?:als|than)(?![\wäöüß])/i
const WITHOUT = words('ohne|without')
/**
 * „mehr/weniger" bei dem, was man nicht stückweise zählt („mehr Strom", „weniger Verbrauch"), hinter einem Wert („2 A mehr")
 * und im Vergleich („mehr als 5 A", „weniger als 3 LEDs" – das regeln CAP/MIN): Das zählt nichts dazu und zieht nichts ab.
 */
const UNCOUNT = 'strom\\w*|leistung\\w*|spannung\\w*|platz|raum|verbrauch\\w*|wärme|hitze|rauschen|reserve\\w*|abstand|kühlung|helligkeit|reichweite|laufzeit|kapazität|genauigkeit|power|current|voltage|space|room'
const countWord = (w: string, cmp: string) => `(?<!${QTY}\\s*)${w}(?!\\s+${cmp}\\s+(?:\\d|(?:${NUM_ALTS})(?![\\wäöüß])))(?!\\s+(?:${UNCOUNT})(?![\\wäöüß]))`
/** „ein Relais weniger": von der vorhandenen Anzahl abziehen. */
const LESS_ALTS = `${countWord('weniger', 'als')}|minus(?!\\s+${QTY})|${countWord('fewer', 'than')}|${countWord('less', 'than')}|nicht\\s+(?:so|zu)\\s+viele?`
const LESS = words(LESS_ALTS), LESS_G = words(LESS_ALTS, 'gi')
/** Wörter, die ausdrücklich dazuzählen – „noch" fehlt hier: „nur noch zwei" setzt fest. „weiter" allein ist eine Richtung („weiter nach rechts"). */
const ADD_ALTS = `zusätzlich\\w*|weitere[nrsm]?|extra|${countWord('mehr', 'als')}|dazu\\w*|hinzu\\w*|ergänz\\w*|another|${countWord('more', 'than')}|additional|add`
/** „noch zwei LEDs", „zwei Taster dazu": zur vorhandenen Anzahl dazuzählen. */
const MORE = words(`noch|plus(?!\\s+${QTY})|${ADD_ALTS}`)
/** „nur noch eine LED mehr", „dann fehlt nur noch ein Taster": ein Dazu-Wort neben „nur noch" zählt dazu („plus" leitet eher
 *  etwas Neues ein: „nur noch 2 LEDs plus Betriebs-LED") */
const ADD_WORD = words(`${ADD_ALTS}|fehl(?:t|en)`)
/** Ausdrücklich gewünscht: beendet eine geerbte Verneinung („ohne LEDs und mit CAN"). */
const POS = words('mit|lieber|eher|besser|soll\\w*|will|möchte|hätte|gern\\w*|doch|with')
/** Füllwörter: Steht vor dem Verneinungswort nur so etwas, steht es vor dem Gemeinten („bitte keine LEDs"). */
const FILLERS = new Set(['bitte', 'ich', 'wir', 'man', 'auch', 'dann', 'also', 'doch', 'die', 'der', 'das', 'den', 'dem', 'des', 'ja', 'nee', 'nein', 'ach', 'so', 'ok', 'okay', 'gern', 'gerne', 'und', 'aber', 'please', 'the'])
/**
 * schwaches Zahlwort – beim Dazuzählen und Abziehen heißt „ein Relais" eins (der Parser zählt es nur bei Relais nicht sicher).
 * Das englische „a" nur vor einem Wort und nicht hinter einer Zahl („2 A" ist die Einheit); „an" ist im Deutschen eine Präposition.
 */
const WEAK = words('ein|eine|einen|einem|einer|one|another|(?<![\\d.,]\\s*)a(?=\\s+[a-zäöüß])')
/** bestimmter Artikel oder „je/pro": bezieht sich auf schon Genanntes („die Pumpen", „je Pumpe") */
const REF = words('die|der|den|das|dem|des|diese[nrsm]?|je|pro|per|each|the')
/** Satzteil spricht von der Versorgung. „Akkustand", „Akkuspannung messen", „Batteriestand" meinen die Messung, nicht die Quelle. */
const SENSE_TAIL = '(?![-\\s]?(?:stand|spannung|füllstand|zustand|ladezustand|level|anzeige|überwach|mess|monitor|voltage))'
const SUPPLY_CUE = words(`netzteil\\w*|versorg\\w*|speis\\w*|eingangsspannung\\w*|betriebsspannung\\w*|stromversorgung|akku${SENSE_TAIL}\\w*|batterie${SENSE_TAIL}\\w*|battery${SENSE_TAIL}|li-?ion\\w*|li-?po\\w*|18650|zellen?|usb(?:-?c)?|hutschiene|bordnetz|dc-?buchse|hohlstecker\\w*|steckernetzteil\\w*|supply|powered|\\d+\\s*s(?:\\d+p)?`)
/** ausdrücklich eine einzelne Zelle – nur dann ersetzt ein Akku-Wort ohne Spannung einen Akkupack */
const SINGLE_CELL = /(?<![\wäöüß])(?:(?:eine|1|einzelne?|einer)\s+(?:li-?ion-?|li-?po-?|18650-?)?(?:zelle|cell)|1\s*s(?:1p)?|einzell\w*|single[- ]cell|18650)(?![\wäöüß])/i
/** „Akku-Laden", „Akkuladung", „Akkustand", „Batteriespannung": Ladeschaltung oder Messung, nicht der Akku als Versorgung */
const BATTERY_FUNCTION = /(?:akku|batterie|battery|li-?ion|li-?po|lipo)[- ]?(?:lad\w*|charg\w*|stand|spannung|füllstand|zustand|level|anzeige|überwach|mess|monitor|voltage)\w*/gi
/** „doch 12 V", „lieber 12 V", „auf 12 V umstellen": eine Spannung als neuer Wert. */
const VOLT_CUE = /(?<![\wäöüß])(?:doch|lieber|eher|besser|auf|nun|jetzt|eigentlich|stattdessen)\s+(?:(?:mit|an|bei|bitte|gleich|ein(?:em)?)\s+)?\d+(?:[.,]\d+)?\s*-?\s*v(?:olt)?(?![a-zäöüß])/i
const VOLT = /\d+(?:[.,]\d+)?\s*-?\s*v(?:olt)?(?![a-zäöüß])/i
/** Satzteil spricht von der Platine (sonst sind „6x6 mm" die Maße eines Bauteils). */
const BOARD_CUE = words('platine\\w*|board\\w*|leiterplatte\\w*|pcb\\w*|größe|abmessung\\w*|format|maße\\w*|außenmaß\\w*')
/** Satzteil verlangt eine eigene Versorgungsschiene („5-V-Ausgang", „5 V für Servos") – „LED für 5 V" nicht. */
const RAIL_CUE = /(?:^|[^\d.,])(?:5|3[.,]3)\s*-?\s*v(?:olt)?[\s-]*(?:ausgang|ausgänge|schiene|rail|output)|(?:ausgang|ausgänge|schiene|rail|output)\w*\s+(?:mit|für|von|auf)?\s*(?:5|3[.,]3)\s*-?\s*v|servo|ws2812|neopixel/i
const CHARGE = words('lad\\w*|charg\\w*')
const BATTERY = /akku|batterie|battery|li-?ion|li-?po|lipo|18650|zelle/i
const MCU_WORD = /mikro-?controller|micro-?controller|esp-?32|\bmcu\b|prozessor|µc/i
/** ausdrücklicher Strom („mit 1 A", „500 mA") – sonst ist ein Laststrom des Parsers nur die Annahme für Relaisspulen. */
const AMP = /\d\s*(?:ma|a|amp\w*)(?![a-zäöüß])/i
/** Lasten, die mehr ziehen als eine Relaisspule */
const NONRELAY = /ventil|valve|pump|l[üu]fter|\bfans?\b|heiz|heater|streifen|strip|solenoid|lampe|licht|leucht|strahler|schütz|summer|türöffner|magnet/i
/** „Relais für die Pumpen", „für 2 Pumpen", „für die beiden neuen Pumpen": die Pumpe schaltet das Relais, an der Platine hängt nur die Spule */
const RELAY_FOR = new RegExp(`(?:relais|relay)\\w*\\s+(?:(?:nur|bloß|jeweils|je)\\s+)?(?:für|for|zum|zur|an)\\s+(?:(?:die|den|das|der|dem|the|meine?[nmrs]?|unsere?[nmrs]?)\\s+)?(?:(?:\\d+|${NUM_ALTS})\\s+)?(?:[a-zäöüß]+e[nrs]?\\s+){0,2}[\\wäöüß-]+`, 'gi')
/** Neuer Teil nur eine Zahl („statt 2 Relais lieber 3")? */
function numberOnly(s: string): number | undefined {
  const m = /^\s*(?:(?:lieber|eher|bitte|doch|nun|jetzt|besser|nur|dann|halt)\s+)*([0-9]+|[a-zäöüß]+)\s*(?:stück|stk\.?)?\s*[.!]?\s*$/i.exec(s)
  if (!m) return undefined
  const n = /^\d+$/.test(m[1]) ? parseInt(m[1], 10) : NUM_WORDS[m[1].toLowerCase()]
  return n !== undefined && n >= 0 ? n : undefined
}

// ---------- Satzteile ----------

/** cap = Obergrenze („höchstens 3"): nie mehr als vorher; keep = bleibt, wie es ist („noch eine LED, die Relais aber nicht") */
type Mode = 'neg' | 'more' | 'less' | 'only' | 'cap' | 'min' | 'set' | 'keep'
/**
 * Satzteil vor dem Zuweisen der Wirkung: carry = darf die Wirkung des Vorgängers erben, comma = hängt per Komma (nicht „und") an,
 * keep = doppelt verneint („die LEDs nicht weglassen" – die Wörter sind schon herausgenommen), contrast = mit „aber" angehängt,
 * scoped = ohne Bindewort vor einem „nicht" abgetrennt („Relais raus nicht die LEDs"), head = das Neue einer Ersetzung („kein
 * RS-485 sondern CAN und die LEDs weg": CAN ist gewünscht, das „weg" dahinter gilt ihm nicht).
 */
interface Raw { text: string; carry: boolean; comma: boolean; keep?: boolean; contrast?: boolean; scoped?: boolean; head?: boolean }
/**
 * own = eigenes Stichwort; after = es steht hinter dem Gemeinten („Relais brauch ich nicht"); inherited = Wirkung vom
 * Nachbarn geerbt (geerbtes Wegnehmen oder Abziehen prüft applySeg noch einmal gegen den Entwurf); prev = Text des Vorgängers.
 */
interface Seg extends Raw { mode: Mode; own: boolean; after: boolean; inherited: boolean; back?: boolean; prev?: string }
type Step = { kind: 'seg'; seg: Seg } | { kind: 'statt'; alt: string; neu: Seg[] }

/** Eigene Wirkung eines Satzteils; after = das Stichwort steht hinter dem Gemeinten („Relais brauch ich nicht"). */
function ownMode(s: string): { mode?: Mode; after: boolean } {
  const hit = ([['neg', NEG], ['less', LESS], ['cap', CAP], ['min', MIN], ['only', ONLY], ['more', MORE], ['set', POS]] as [Mode, RegExp][])
    .map(([mode, re]) => ({ mode, m: re.exec(s) })).find(x => x.m)
  if (!hit) return { after: false }
  const m = hit.m!
  const before = s.slice(0, m.index).toLowerCase().split(/[^\wäöüß²-]+/).filter(w => w && !FILLERS.has(w))
  // „nur noch eine LED mehr", „nur noch 2 Taster dazu", „dann fehlt nur noch ein Taster": das „nur" gehört zum Dazuzählen
  if (hit.mode === 'only' && /noch$/i.test(m[0]) && ADD_WORD.test(s.slice(0, m.index) + ' ' + s.slice(m.index + m[0].length))) return { mode: 'more', after: before.length > 0 }
  return { mode: hit.mode, after: before.length > 0 }
}
const CONJ = /(?<!-)\s+(und|sowie|oder|aber|außerdem|dafür|sondern|stattdessen|and|or|but)\s+/i
/** An „und/oder" und Komma erbt der nächste Teil die Wirkung, an „aber/sondern/dafür" nicht. */
const CARRY = /^(?:,|und|sowie|oder|and|or)$/i
const LEAD_CONJ = /^(und|sowie|oder|aber|außerdem|dafür|sondern|stattdessen|and|or|but)\s+/i
/** Gegensatz: „noch eine LED, aber nicht die Relais" */
const CONTRAST = /^(?:aber|but)$/i

/** „nicht" mitten im Satz – außer „nicht nur", „nicht mehr als", „nicht so viele" (die regeln ONLY/CAP/LESS). */
const NICHT_MID = /(?<![\wäöüß])nicht(?![\wäöüß])(?!\s+(?:nur|mehr\s+als|so\s+viele?|zu\s+viele?)(?![\wäöüß]))/gi
/** „nicht" am Ende oder vor „mehr/nötig/gebraucht/haben/sein/einbauen …": verneint, was davor steht („Relais nicht mehr", „LEDs nicht einbauen", „LEDs müssen nicht sein"). */
const NICHT_TAIL = /^(?:$|(?:(?:unbedingt|wirklich|zwingend)\s+)?(?:mehr|nötig|notwendig|gebraucht|erforderlich|benötigt|gewünscht|needed|required|haben|sein|drauf|dabei|rein|bestück\w*|einbau\w*|verbau\w*|einplan\w*|vorseh\w*|vorgesehen|verwend\w*|nutzen|nehmen)(?![\wäöüß]))/i
/** „Relais brauch ich nicht wirklich", „die LEDs will ich nicht haben": das Verb davor macht das „nicht" zur Verneinung des Genannten. */
const NEED_END = /(?<![\wäöüß])(?:brauch|benötig|will|wollen|möcht|mag|hätt)\w*(?:\s+[\wäöüß]+){0,2}\s*$/i
/** Nebensatz („wenn das nicht zu teuer ist", „falls nicht schon drin") oder Relativsatz („eine LED die nicht blinkt") vor dem „nicht": es verneint kein Bauteil. */
const SUBORD = /(?<![\wäöüß])(?:wenn|falls|sofern|soweit|solange|sobald|ob|dass|weil|obwohl|damit|unless|if)(?![\wäöüß])|[\wäöüß-]\s+(?:die|der|das|welche[rsnm]?|which|that)\s*$/i

/**
 * Ein „nicht" mitten im Satzteil verneint nur, was es meint – wie NEG_BEFORE/NEG_AFTER im Parser:
 *  - am Ende, vor „mehr/nötig/haben/einbauen" oder nach „brauch ich/will ich": das Davor („Relais nicht mehr") – bleibt;
 *  - vor etwas Erkennbarem („Netzteil 12 V nicht 24 V", „mit CAN-Bus nicht RS-485"): der Teil wird davor geteilt;
 *  - sonst („LED die nicht blinkt", „2 Relais nicht so groß", „wenn das nicht zu aufwendig ist") gar nichts – es fällt weg.
 */
function scopeNicht(text: string): string[] {
  const out: string[] = []
  let cur = text, from = 0
  for (;;) {
    NICHT_MID.lastIndex = from
    const m = NICHT_MID.exec(cur)
    if (!m) break
    const left = cur.slice(0, m.index), rest = cur.slice(m.index + m[0].length).trim()
    from = m.index + m[0].length
    // („die Relais nicht weglassen" – doppelt verneint – nimmt cancelDoubleNeg vorher heraus)
    // „nicht" vorn („nicht die Relais", „bitte nicht die LEDs"): verneint das Folgende
    if (!left.toLowerCase().split(/[^\wäöüß²-]+/).some(w => w && !FILLERS.has(w))) continue
    if (SUBORD.test(left)) { cur = left + ' '.repeat(m[0].length) + cur.slice(from); continue }
    if (NICHT_TAIL.test(rest) || NEED_END.test(left)) continue
    if (itemish(rest)) { out.push(left.trim()); cur = cur.slice(m.index); from = m[0].length; continue }
    cur = left + ' '.repeat(m[0].length) + cur.slice(from)
  }
  out.push(cur.replace(/\s{2,}/g, ' ').trim())
  return out.filter(Boolean)
}

/** Bedingungs- und dass-Satz („wenn möglich CAN-Bus", „dass die Relais wegfallen"): ein Wunsch, aber ohne geerbte Wirkung. */
const COND_ALTS = 'wenn|falls|sofern|soweit|solange|sobald|ob|dass|unless|if'
const COND_START = new RegExp(`^(?:${COND_ALTS})(?![\\wäöüß])`, 'i')
/** Subjekt hinter „da/denn/damit" – erst dann leiten sie einen Nebensatz ein („die LED da oben", „weg damit" nicht). */
const SUBJ = '(?:ich|wir|man|es|er|sie|du|i|we|it)'
/** Artikel hinter „da/denn/damit": „denn/damit die Relais …" leitet immer einen Nebensatz ein, „da" nur mit Verb am Ende (reasonAt) */
const ART = '(?:die|der|das|den|dem|des|mein\\w*|unser\\w*|dies\\w*|ein\\w*|the)'
/**
 * Begründung, Zweck, Einräumung („weil ich mehr Pumpen habe", „damit ich 4 Pumpen schalten kann", „obwohl die LEDs reichen",
 * „um die Pumpen anzusteuern"): Sie beschreiben, verlangen aber nichts – der Rest des Satzteils (bis zum Komma) fällt weg.
 */
const REASON = new RegExp(`(?<![\\wäöüß])(?:(?:weil|obwohl|obgleich|wenngleich|zumal|sodass|so\\s+dass|(?:auch|selbst)\\s+wenn|because|although|though|so\\s+that)(?![\\wäöüß])|(?:da|denn|damit)\\s+${SUBJ}(?![\\wäöüß])|(?:denn|damit)\\s+${ART}(?![\\wäöüß])|um\\s+[^]*?(?:(?<![\\wäöüß])zu\\s+[a-zäöüß]+|[a-zäöüß]{2,}zu[a-zäöüß]{3,})\\s*$)`, 'i')
/** „da" mit Artikel: Ortsangabe („da die LEDs weg", „mach da eine LED dazu") oder Nebensatz („da die Relais zu groß sind") */
const REASON_ART = new RegExp(`(?<![\\wäöüß])da\\s+${ART}(?![\\wäöüß])`, 'gi')
/** gebeugtes Verb am Satzende eines Nebensatzes */
const FINITE_END = /(?<![\wäöüß])(?:ist|sind|war|waren|hat|habe|haben|hätte[nt]?|wäre[nt]?|reicht|reichen|brauch\w*|kann|können|muss|müssen|soll\w*|darf|dürfen|will|wollen|möchte[nt]?|wird|werden|gibt|geht|gehen|passt|passen|fehlt|fehlen|is|are|has|have)\s*$/i
/** Wörter auf -t/-en, die keine Verben sind */
const NOT_VERB = /^(?:nicht|jetzt|sonst|selbst|erst|bereits|zuerst|zuletzt|komplett|direkt|separat|gesamt|insgesamt|meist|dort|unten|oben|hinten|vorne|außen|innen|rechts|links|extra|bitte|noch|mehr)$/i
/**
 * Endet der Satzteil auf ein gebeugtes Verb („da die Relais zu groß sind", „da die Pumpen mehr ziehen")? Ein klein geschriebenes
 * Wort auf -en/-t zählt auch – außer Änderungswörtern („da die LEDs weg", „da eine LED mehr", „da die LEDs entfernen"). Wer alles
 * klein schreibt, dessen „pumpen" kann ein Bauteil sein.
 */
function finiteEnd(clause: string): boolean {
  const t = clause.trim().replace(/[.!?]+$/, '')
  if (FINITE_END.test(t)) return true
  const w = /([\wäöüßÄÖÜ-]+)$/.exec(t)?.[1]
  if (!w || w.length < 4 || !/^[a-zäöüß]+(?:en|ern|eln|t)$/.test(w) || NOT_VERB.test(w) || NEG.test(w) || MORE.test(w) || LESS.test(w)) return false
  return /[A-ZÄÖÜ]/.test(t.slice(1)) || !itemish(w)
}
const CONJ_G = new RegExp(CONJ.source, 'gi')
/**
 * Ende eines Nebensatzes, der bei from beginnt. Ein gebeugtes Verb schließt ihn: Beginnt dahinter nach „und/aber/…" ein neuer
 * Wunsch mit eigenem Stichwort („da die LEDs reichen und noch ein Taster", „da die Relais schaltbar sein sollen und ohne LEDs"),
 * endet er am Bindewort – sonst am Ende des Satzteils. Was den Nebensatz fortsetzt, gehört dazu: ein weiteres Verb am Ende
 * („… und die Relais zu laut sind"), „auch" („… und die Relais auch nicht"), ein bloßes „nicht" („… und die Relais nicht") oder
 * ein Teil ohne Stichwort („… und CAN-Bus"). closed = der Nebensatz endet mit einem gebeugten Verb.
 */
function clauseEnd(text: string, from: number): { end: number; closed: boolean } {
  const s = text.slice(from), cs = [...s.matchAll(CONJ_G)]
  // closed, sobald ein gebeugtes Verb vor einem Bindewort steht: Das ist ein Nebensatz, auch wenn ein Teil ohne eigenen Wunsch
  // ihn fortsetzt („da die LEDs reichen und die Taster auch")
  let closed = false
  for (let i = 0; i < cs.length; i++) {
    const at = cs[i].index!, next = s.slice(at + cs[i][0].length, cs[i + 1]?.index ?? s.length)
    closed ||= finiteEnd(s.slice(0, at))
    if (closed && !finiteEnd(next) && ownMode(next).mode && !ALSO.test(next) && !bareNicht(next)) return { end: from + at, closed: true }
  }
  return { end: text.length, closed: closed || finiteEnd(s) }
}
/** Begründung im Satzteil als [Anfang, Ende), sonst undefined. „da" mit Artikel nur, wenn ein gebeugtes Verb sie schließt. */
function reasonAt(text: string): [number, number] | undefined {
  let at = REASON.exec(text)?.index
  for (const m of text.matchAll(REASON_ART)) if ((at === undefined || m.index! < at) && clauseEnd(text, m.index!).closed) { at = m.index!; break }
  return at === undefined ? undefined : [at, clauseEnd(text, at).end]
}
/** Kein-/Nicht-Wort, das ein Wegnehmen verneinen kann („nicht die Relais weglassen", „vergiss die LEDs nicht") */
const NEGATOR = /(?<![\wäöüß])(?:nicht(?!\s+(?:nur|mehr\s+als|so\s+viele?|zu\s+viele?)(?![\wäöüß]))|kein(?:e[nrms]?)?|don'?t|do\s+not|never)(?![\wäöüß])/i
const REMOVE_ALTS = 'entfern\\w*|streich\\w*|lösch\\w*|weglass\\w*|wegnehm\\w*|wegmach\\w*|(?:he)?raus(?:nehm|nimm|genommen|mach|gemacht|werf|wirf|geworfen|lass|gelassen)\\w*|(?:he)?raus|weg|verzicht\\w*|vergess\\w*|vergiss\\w*|vergesst|remov\\w*|delet\\w*|drop\\w*|forget\\w*'
const REMOVE_VERB = words(REMOVE_ALTS), REMOVE_VERB_G = words(REMOVE_ALTS, 'gi')
/** „brauch ich nicht": das „nicht" verneint den Bedarf – ein Wegnehmen-Wort dahinter bestätigt es nur */
const NEED_NOT = /(?<![\wäöüß])(?:brauch|benötig)\w*(?:\s+[\wäöüß]+){0,2}\s*$/i
/** Bindewort zwischen zwei Teilen („keine LEDs und die Relais entfernen", „LEDs weg aber Relais nicht") */
const CONJ_WORD = /(?<![\wäöüß-])(?:und|oder|sowie|aber|and|or|but)(?![\wäöüß])/i
/** „oder" unter einem „kein" verbindet eine Aufzählung, die das „kein" ganz verneint („keine LEDs oder Relais entfernen") */
const OR_WORD = /(?<![\wäöüß-])(?:oder|or)(?![\wäöüß])/i, OR_G = new RegExp(OR_WORD.source, 'gi')
/** „vergessen/verzichten … nicht" verneint das Verb für alles dazwischen: „vergiss X, Y aber nicht" ist kein Wunsch */
const NOT_IDIOM = /^(?:vergess|vergiss|vergesst|verzicht|forget)/i
/** nur Füllwörter („bitte", „die", …)? */
const onlyFillers = (s: string) => !s.toLowerCase().split(/[^\wäöüß²-]+/).some(w => w && !FILLERS.has(w))
/**
 * Doppelt verneint („nicht die Relais weglassen", „bitte nicht die LEDs entfernen", „die LEDs bitte nicht komplett weglassen",
 * „vergiss die LEDs nicht", „entferne keine LEDs", „Ich möchte nicht auf die LEDs verzichten"): Beide Wörter fallen weg, das
 * Genannte bleibt bzw. wird gewünscht. Liefert den Rest, sonst undefined.
 * Kein doppeltes Verneinen: „Relais nicht nötig – entfernen", „brauch ich nicht, weg", „keine LEDs mehr, raus damit",
 * „entfern die Relais nicht die LEDs" (das „nicht" steht vor etwas Erkennbarem) – und nicht über ein Bindewort hinweg:
 * „LEDs weg und Relais nicht", „keine LEDs und die Relais entfernen" verneinen und entfernen verschiedene Teile. Ausnahmen:
 * „vergiss/verzichte auf X und Y nicht" (das „nicht" gehört zum Verb) und „keine X oder Y entfernen" (das „kein" gilt beiden).
 */
function cancelDoubleNeg(s: string): string | undefined {
  // „aber nicht ohne Relais" = mit Relais
  const no = /(?<![\wäöüß])nicht\s+(?:ohne|without)(?![\wäöüß])/i.exec(s)
  if (no) return (s.slice(0, no.index) + s.slice(no.index + no[0].length)).replace(/\s{2,}/g, ' ').trim()
  const n = NEGATOR.exec(s)
  if (!n) return undefined
  const left = s.slice(0, n.index), rest = s.slice(n.index + n[0].length)
  const blank = left + ' '.repeat(n[0].length) + rest
  const v = REMOVE_VERB.exec(blank)
  if (!v) {
    // „nicht weniger LEDs", „keinesfalls weniger Relais": die Verneinung direkt vor „weniger" hebt das Abziehen auf
    const l = /^nicht/i.test(n[0]) ? LESS.exec(rest) : null
    return l && !rest.slice(0, l.index).trim() ? (left + ' ' + rest.slice(l.index + l[0].length)).replace(/\s{2,}/g, ' ').trim() : undefined
  }
  // was zwischen Verneinung und Verb steht (Verb dahinter: „nicht die LEDs entfernen"; davor: „entferne die LEDs nicht")
  const after = v.index > n.index
  const gap = after ? blank.slice(n.index + n[0].length, v.index) : blank.slice(v.index + v[0].length, n.index)
  // Verb vor der Verneinung: dazwischen darf nur sein eigenes Objekt stehen, kein zweiter Teil („entferne die LEDs und die Relais nicht")
  // – außer „vergiss die LEDs und die Relais nicht", „verzichte auf die LEDs und Relais nicht": da verneint das „nicht" das Verb
  if (!after && CONJ_WORD.test(gap) && !NOT_IDIOM.test(v[0])) return undefined
  // Verb dahinter, das einen eigenen Teil beginnt („nicht die LEDs und entferne die Relais"): es gehört nicht zur Verneinung
  if (after && /(?:^|[\s,])(?:und|oder|sowie|aber|and|or|but)\s*$/i.test(gap)) return undefined
  if (/^nicht/i.test(n[0])) {
    if (rest.trim() && NICHT_TAIL.test(rest.trim())) return undefined
    if (NEED_NOT.test(left)) return undefined
    // „entfern die Relais nicht die LEDs", „die Relais nicht die LEDs entfernen": Davor und dahinter steht je etwas – das „nicht"
    // nimmt das Folgende aus. „Ich möchte nicht auf die LEDs verzichten", „lösche nicht die LEDs" verneinen dagegen das Verb.
    if (itemish(left.replace(NEG_G, ' ')) && itemish(after ? gap : rest)) return undefined
  } else if (after) {
    // „keine LEDs entfernen", „keine LEDs oder Relais entfernen" – nicht „keine LEDs mehr entfernen" (= weg damit) und nicht über
    // „und/aber" hinweg („keine LEDs und die Relais entfernen")
    if (CONJ_WORD.test(gap.replace(OR_G, ' ')) || /(?<![\wäöüß])(?:mehr|nötig|notwendig|gebraucht|more)(?![\wäöüß])/i.test(gap)) return undefined
  } else if (!onlyFillers(blank.slice(0, v.index)) || !onlyFillers(gap)) return undefined   // „entferne keine LEDs" – nicht „LEDs weg keine Relais"
  return (blank.slice(0, v.index) + blank.slice(v.index + v[0].length)).replace(/\s{2,}/g, ' ').trim()
}

/** Verneint der Teil nur mit einem bloßen „nicht" („die Relais aber nicht", „aber nicht die Relais") – kein „nicht mehr/nötig",
 *  kein „brauch ich nicht", kein weiteres Verneinungswort? */
function bareNicht(t: string): boolean {
  const m = /(?<![\wäöüß])nicht(?![\wäöüß])/i.exec(t)
  if (!m) return false
  const left = t.slice(0, m.index), rest = t.slice(m.index + m[0].length).trim()
  if ((rest && NICHT_TAIL.test(rest)) || NEED_END.test(left)) return false
  return !NEG.test(left + ' ' + rest)
}

/** Teilt an Bindewörtern, vor einem „ohne/kein" mitten im Satz („noch 2 Relais ohne Status-LEDs") und vor einem „nicht", das Folgendes verneint. */
function splitConj(text: string, firstCarry: boolean): Raw[] {
  // Begründungen und Zwecke verlangen nichts: weglassen – bis zum Ende des Satzteils oder bis zum Bindewort, hinter dem ein neuer
  // Wunsch beginnt („ohne Relais, da die LEDs reichen und noch ein Taster")
  const why = reasonAt(text)
  if (why) text = (text.slice(0, why[0]) + text.slice(why[1])).replace(/^\s+/, '')
  if (!text.trim()) return []
  // Bindewort am Anfang eines Teils („…, sondern 12 V"): es entscheidet über das Erben, nicht das Komma davor
  let firstComma = firstCarry, firstContrast = false
  const lead = LEAD_CONJ.exec(text)
  if (lead) { text = text.slice(lead[0].length); firstCarry = CARRY.test(lead[1]); firstComma = false; firstContrast = CONTRAST.test(lead[1]) }
  // „…, falls die LEDs reichen": ein Nebensatz nach dem Komma erbt nichts und gibt nichts zurück
  if (COND_START.test(text.trim())) { firstCarry = false; firstComma = false }
  // „nicht die LEDs und Relais entfernen", „die LEDs und Relais nicht entfernen": die doppelte Verneinung gilt für alle Teile –
  // sofern sonst nichts wegnimmt. Ein „kein" gehört nur zu seinem Teil: „keine LEDs und die Relais entfernen" nimmt beides weg –
  // außer vor einer oder-Aufzählung („keine LEDs oder Relais entfernen"; „auf keinen Fall", „keine der" sind schon „nicht", steps)
  const n0 = NEGATOR.exec(text), after0 = n0 ? text.slice(n0.index + n0[0].length) : '', v0 = REMOVE_VERB.exec(after0)
  const whole = n0 && (!/^kein/i.test(n0[0]) || !!v0 && OR_WORD.test(after0.slice(0, v0.index))) ? cancelDoubleNeg(text) : undefined
  const allKeep = whole !== undefined && !NEG.test(whole) && !LESS.test(whole)
  if (allKeep) text = whole
  const parts = text.split(CONJ)
  // „die LEDs aber weg", „die Relais aber nicht": „aber" ist hier nur Partikel – das bloße „weg/nicht" gehört zum Teil davor
  const items: { text: string; conj?: string; contrast: boolean }[] = [{ text: parts[0], contrast: firstContrast }]
  for (let i = 2; i < parts.length; i += 2) {
    const conj = parts[i - 1], prev = items[items.length - 1], o = ownMode(parts[i])
    if (CONTRAST.test(conj) && prev.text.trim() && (o.mode === 'neg' || o.mode === 'less') && !namesSomething(parts[i])) { prev.text += ` ${conj} ${parts[i]}`; prev.contrast = true; continue }
    items.push({ text: parts[i], conj, contrast: CONTRAST.test(conj) })
  }
  const out: Raw[] = []
  items.forEach((it, i) => {
    const carry = i === 0 ? firstCarry : CARRY.test(it.conj!.trim()) && !COND_START.test(it.text.trim())
    // Nebensätze („…, falls die LEDs nicht reichen", „wenn möglich mit CAN") sind eigene Teile ohne geerbte Wirkung
    const split = it.text.split(new RegExp(`(?<=\\S)\\s+(?=(?:ohne|kein(?:e[nrms]?)?|without)\\s+(?!mehr(?![\\wäöüß])|davon(?![\\wäöüß])|more\\b|any\\b)[\\wäöüß])|(?<=\\S)\\s+(?=(?:${COND_ALTS})\\s+[\\wäöüß])`, 'i'))
    // „entferne keine LEDs": steht davor nur das Verb, gehört es zum „kein"-Teil (doppelt verneint)
    for (let j = split.length - 1; j > 0; j--) if (/^kein/i.test(split[j]) && REMOVE_VERB.test(split[j - 1]) && onlyFillers(split[j - 1].replace(REMOVE_VERB_G, ' '))) split.splice(j - 1, 2, `${split[j - 1]} ${split[j]}`)
    const sub: { text: string; keep?: boolean; scoped?: boolean }[] = []
    for (const s of split) {
      const k = allKeep ? s.trim() : cancelDoubleNeg(s.trim())
      if (k !== undefined) { sub.push({ text: k, keep: true }); continue }
      // abgetrennt ab „nicht": „die LEDs weg nicht die Relais entfernen" – der Teil ist selbst doppelt verneint, die Relais bleiben.
      // („die LEDs nicht die Relais entfernen" lässt sich als „die LEDs nicht, die Relais entfernen" und als „die LEDs, nicht die
      // Relais entfernen" lesen – das Verb gehört keinem der beiden sicher, also bleibt beides.)
      scopeNicht(s.trim()).forEach((t, j) => {
        const c = j ? cancelDoubleNeg(t) : undefined
        sub.push(c !== undefined ? { text: c, keep: true, scoped: true } : { text: t, ...(j ? { scoped: true } : {}) })
      })
    }
    sub.forEach((s, j) => {
      if (!s.text.trim()) return
      out.push({ text: s.text.trim(), carry: j === 0 ? carry : false, comma: j === 0 && i === 0 && firstComma, ...(s.keep ? { keep: true } : {}), ...(s.scoped ? { scoped: true } : {}), ...(j === 0 && it.contrast ? { contrast: true } : {}) })
    })
  })
  return out
}
/** Erkennt der Parser in dem Text etwas, das man einbauen oder weglassen kann? */
function namesPart(p: ReturnType<typeof parseRequirements>): boolean {
  return p.req.features.some(f => f !== 'lipo') || !!p.req.extras?.length || !!p.req.missing?.length
    || p.known.some(k => k.startsWith('counts.') || k === 'motorVoltage' || k === 'loadCurrent')
}
const itemish = (s: string) => { const p = parseRequirements(s); return namesPart(p) || p.known.includes('power') || VOLT.test(s) }
/** „statt der Relais zwei Motoren" ohne „lieber": das erste Erkennbare ist das Alte, der Rest das Neue. */
function splitAltNeu(rest: string): [string, string] {
  const ws = rest.split(/\s+/)
  for (let i = 1; i < ws.length; i++) {
    const a = ws.slice(0, i).join(' '), b = ws.slice(i).join(' ')
    if (itemish(a) && (itemish(b) || numberOnly(b) !== undefined)) return [a, b]
  }
  return [rest, '']
}
/** Teil beginnt mit „auch/ebenso/ebenfalls" („nicht bloß die LEDs sondern auch die Relais weg") */
const ALSO_START = /^\s*(?:auch|ebenso|ebenfalls|also)(?![\wäöüß])/i
/** Nennt der Text etwas, und nur, was der Entwurf schon hat („die Relais" bei einem Entwurf mit Relais – „CAN" ohne CAN-Bus nicht)? */
function inDesign(r: Requirements, text: string): boolean {
  const p = parseRequirements(text.replace(NEG_G, ' '))
  const named: (Feature | Extra)[] = [...p.req.features.filter(f => f !== 'lipo'), ...(p.req.extras ?? [])]
  return namesPart(p) && named.every(k => has(r, k)) && (p.req.missing ?? []).every(m => !!r.missing?.includes(m))
}
/**
 * „nicht die LEDs entfernen sondern die Relais", „lösche nicht die LEDs sondern die Relais", „nicht die LEDs sondern die Relais
 * entfernen", „nicht die LEDs sondern ein Relais weniger": keine Ersetzung – das Verneinte bleibt, weg kommt (bzw. weniger wird),
 * was nach „sondern" steht. Liefert den Teil, der wegnimmt (mit eigener Wirkung, sonst mit „ohne" davor), sonst undefined.
 * Ersetzungen bleiben es (replacement): „nicht alle LEDs weg sondern nur 2" (danach nur eine Anzahl), „nicht bloß die LEDs sondern
 * auch die Relais weg" („auch"), „kein RS-485 sondern CAN und die LEDs weg", „keine Relais sondern Ventile und eine LED weniger"
 * (das Wegnehmen gehört erst einem späteren Teil). Ein Verb am Ende gilt der ganzen Aufzählung hinter „sondern" nur, wenn deren
 * Teile kein eigenes Stichwort haben und nennen, was der Entwurf hat („nicht die LEDs sondern die Relais und den Eingangsschutz
 * entfernen" – nicht „keine Status-LEDs sondern eine Betriebs-LED und den Eingangsschutz weg").
 */
function notButRemove(piece: string, r: Requirements): string | undefined {
  const so = /^(.+?)\s+sondern\s+(.+)$/i.exec(piece)
  // der erste Teil hinter „sondern" entscheidet: nennt er nichts („nur 2 und noch ein Taster"), ist es eine Anzahl für das Verneinte
  if (!so || !NEGATOR.test(so[1]) || ALSO_START.test(so[2]) || !namesSomething(so[2].split(CONJ)[0])) return undefined
  // das Verb gehört zur Verneinung davor („nicht … entfernen") oder das Wegnehmen steht nur hinter „sondern"
  if (cancelDoubleNeg(so[1]) === undefined) {
    if (REMOVE_VERB.test(so[1])) return undefined
    const parts = so[2].split(CONJ).filter((_, i) => i % 2 === 0), list = parts.slice(0, -1)
    const first = REMOVE_VERB.test(parts[0]) || LESS.test(parts[0])
    if (!first && !(list.length && REMOVE_VERB.test(parts[parts.length - 1]) && list.every(p => !ownMode(p).mode && inDesign(r, p)))) return undefined
  }
  const m = ownMode(so[2]).mode
  return m && m !== 'set' ? so[2] : `ohne ${so[2]}`
}
/** Altes und Neues eines Ersetzungswunsches („X statt Y", „statt Y lieber X", „ersetze Y durch X", „Y durch X ersetzen"). */
function replacement(piece: string): { alt: string; neu: string } | undefined {
  const st = /^(.*?)(?<![\wäöüß])(?:an)?statt\s+(.+)$/i.exec(piece)
  if (st) {
    const neu = st[1].trim(), alt = st[2].trim()
    if (neu) return { alt, neu }
    const m = /^(.+?)\s+(?:lieber|eher|nun|jetzt|doch|bitte|besser|nur|nehm\w*|nimm|soll\w*(?:\s+es)?|will\s+ich|möchte\s+ich|hätte\s+ich(?:\s+gern\w*)?)\s+(.+)$/i.exec(alt)
    if (m) return { alt: m[1], neu: m[2] }
    const [a, n] = splitAltNeu(alt)
    return { alt: a, neu: n }
  }
  // „keine Relais sondern Ventile", „nicht 2 Relais sondern 3" – wie „Ventile statt Relais" (nicht: „nicht nur … sondern auch")
  const ks = /^(?:(?:bitte|doch|also|nee|nein|ach)\s+)*(?:kein(?:e[nrms]?)?|nicht(?!\s+nur(?![\wäöüß])))\s+(.+?)\s+sondern\s+(.+)$/i.exec(piece)
  if (ks) return { alt: ks[1], neu: ks[2] }
  const e1 = /^(?:bitte\s+)?(?:ersetz\w*|tausch\w*)\s+(.+?)\s+(?:durch|gegen|mit)\s+(.+)$/i.exec(piece)
  if (e1) return { alt: e1[1], neu: e1[2] }
  const e2 = /^(.+?)\s+(?:durch|gegen)\s+(.+?)\s+(?:ersetz\w*|tausch\w*|austausch\w*)(?:\s+bitte)?$/i.exec(piece)
  if (e2) return { alt: e2[1], neu: e2[2] }
  return undefined
}
const ALSO = words('auch|ebenso|ebenfalls|too|as\\s+well')
/** Nennt der Satzteil außer dem Stichwort etwas? „die brauch ich nicht" nicht – es meint den Teil davor. */
const namesSomething = (text: string) => itemish(text.replace(NEG_G, ' ').replace(LESS, ' ').replace(MORE, ' '))
/**
 * Wirkungen zuweisen: eigene, sonst vom Vorgänger geerbte.
 *  - Vorwärts erbt der nächste Teil an „und/oder" und am Komma („ohne LEDs, Relais und Eingangsschutz") – ein Wegnehmen oder
 *    Abziehen aber nur, wenn das Stichwort vorn stand: „Relais raus und CAN-Bus" will den CAN-Bus.
 *  - Ein nachgestelltes „brauch ich nicht"/„weniger"/„dazu" gilt rückwärts über „und" („LEDs und Relais brauch ich nicht"),
 *    über ein Komma nur in einer Aufzählung mit „und" („LEDs, Relais und Taster brauch ich nicht") oder wenn der Teil selbst
 *    nichts nennt („die Relais, brauch ich nicht"). „Zwei Taster, die Relais brauch ich nicht" will die Taster.
 */
function assignModes(raw: Raw[]): Seg[] {
  const segs: Seg[] = []
  let fwd: Mode | undefined   // was der letzte Teil weitergibt
  for (const x of raw) {
    let o = ownMode(x.text)
    const prev = segs[segs.length - 1]
    // doppelt verneint: bleibt bzw. wird gewünscht – zählt nur dazu, wenn es dasteht („vergiss die zusätzliche LED nicht")
    if (x.keep && o.mode !== 'more' && o.mode !== 'only' && o.mode !== 'cap') o = { mode: 'set', after: false }
    // das Neue einer Ersetzung ist gewünscht – auch wenn dahinter etwas wegkommt („statt Relais lieber Ventile und die LEDs weg")
    else if (x.head && !o.mode) o = { mode: 'set', after: false }
    // „noch eine LED, die Relais aber nicht", „ein Relais weniger, die LEDs nicht", „LEDs weg, die Relais nicht":
    // das bloße „nicht" nimmt das Genannte von der Wirkung davor aus – es bleibt, wie es ist („die Relais auch nicht" erbt dagegen).
    // Über „und" oder ganz ohne Bindewort nur hinter einem Wegnehmen-Verb („Relais raus und nicht die LEDs", „LEDs weg und Relais
    // nicht", „Relais raus nicht die LEDs" – das Verb fehlt im zweiten Teil); „keine LEDs und nicht die Relais" zählt dagegen zwei
    // Verneinungen auf.
    else if (o.mode === 'neg' && prev && !ALSO.test(x.text) && bareNicht(x.text)
      && ((x.contrast || x.carry || x.scoped) && ['more', 'less', 'only', 'cap', 'min'].includes(prev.mode)
        || (x.contrast || x.comma || (x.carry || x.scoped) && removesByVerb(prev)) && prev.own && prev.mode === 'neg')) o = { mode: 'keep', after: false }
    // „LEDs weg, die Relais auch": „auch" übernimmt die Wirkung des Vorgängers, wo sie auch steht
    const inh = x.carry && prev ? (ALSO.test(x.text) ? prev.mode : fwd) : undefined
    // „keine Relais, nur Taster", „ohne Relais und nur Taster": ein „nur" vorn stellt das Gewünschte dem Weggenommenen gegenüber –
    // der Teil ist gewünscht und erbt kein Wegnehmen, Abziehen oder Begrenzen (mit Zahl setzt „nur 2" fest, das regelt ONLY)
    if (!o.mode && inh && inh !== 'set' && ONLY_LEAD.test(x.text) && namesSomething(x.text)) o = { mode: 'set', after: false }
    const mode = o.mode ?? inh ?? 'set'
    segs.push({ ...x, mode, own: !!o.mode, after: o.after, inherited: !o.mode && !!inh && inh !== 'set', ...(prev ? { prev: prev.text } : {}) })
    fwd = o.mode ? (o.after && (o.mode === 'neg' || o.mode === 'less') ? undefined : o.mode) : inh
  }
  for (let i = segs.length - 1; i > 0; i--) {
    const s = segs[i]
    if (!s.own || !s.after || (s.mode !== 'neg' && s.mode !== 'less' && s.mode !== 'more')) continue
    let conj = false
    const bare = !namesSomething(s.text)
    for (let j = i; j > 0 && segs[j].carry && !segs[j - 1].own; j--) {
      if (segs[j].comma && !conj && !(bare && j === i)) break
      if (!segs[j].comma) conj = true
      segs[j - 1].mode = s.mode; segs[j - 1].inherited = true; segs[j - 1].back = true
    }
  }
  // gespiegelt: „die LEDs nicht und die Relais weg", „nicht die LEDs, aber die Relais entfernen" – ein bloßes „nicht" vor einem
  // Teil, der selbst mit einem Verb wegnimmt, nimmt das Genannte aus (allein meint „nicht die Relais" dagegen: weg damit)
  for (let i = 0; i + 1 < segs.length; i++) {
    const s = segs[i], nx = segs[i + 1]
    if (s.own && s.mode === 'neg' && !s.keep && bareNicht(s.text) && !ALSO.test(s.text) && (nx.carry || nx.contrast) && nx.own && nx.mode === 'neg' && removesByVerb(nx) && !ALSO.test(nx.text)) s.mode = 'keep'
  }
  return segs
}
/** Nimmt der Teil ausdrücklich mit einem Verb weg („Relais raus", „entferne die Relais", „weg mit den Relais")? */
const removesByVerb = (s: Raw) => !s.keep && REMOVE_VERB.test(s.text)
/**
 * Was das Verb verneint und nicht ein Bauteil, wirkt wie „nicht": „auf keinen Fall", „in keinem Fall", „unter keinen Umständen",
 * „keinesfalls", „keineswegs" und „keine der/von den" – „auf keinen Fall die LEDs und die Relais entfernen", „entferne auf keinen
 * Fall die LEDs", „keine der LEDs und Relais entfernen" behalten alles. Ein „kein" vor dem Gemeinten („keine LEDs und die Relais
 * entfernen", „mit keinen LEDs") bleibt, wie es ist.
 */
function verbNegation(s: string): string {
  return s
    .replace(/(?<![\wäöüß])(?:auf|in|unter|zu|bei|aus|um)\s+(?:gar\s+)?kein(?:e[nmrs]?)?\s+([\wäöüß-]+)/gi, (m, w: string, at: number, all: string) => itemish(w) ? m : adverbialNot(all, at, m.length))
    .replace(/(?<![\wäöüß])keine?s(?:falls|wegs)(?![\wäöüß])/gi, (m, at: number, all: string) => adverbialNot(all, at, m.length))
    .replace(/(?<![\wäöüß])kein(?:e[nmrs]?|s)?(?=\s+(?:der|des|von|davon)(?![\wäöüß]))/gi, 'nicht')
}
/** Wörter direkt hinter „auf keinen Fall", die kein Bauteil einleiten („auf keinen Fall mehr LEDs", „keinesfalls nur 2") */
const ADVERB_NEXT = /^\s*(?:mehr|weniger|noch|nur|so|zu|alle|beide|ganz|komplett|gar|wirklich|bitte|more|less|fewer|only)(?![\wäöüß])/i
/**
 * „auf keinen Fall"/„keinesfalls" an Stelle at: Verneint es ein Wegnehmen im selben Satzteil („auf keinen Fall die LEDs und die
 * Relais entfernen", „entferne auf keinen Fall die LEDs"), wird es „nicht" – das hebt das Wegnehmen auf. Sonst verneint es das
 * Genannte dahinter wie ein „keine" („ich will auf keinen Fall LEDs und Relais" = „ich will keine LEDs und Relais" – beide weg; ein
 * „nicht" verneinte nur das erste). Steht dahinter nichts Erkennbares („LEDs brauch ich auf keinen Fall"), bleibt es „nicht".
 */
function adverbialNot(all: string, at: number, len: number): string {
  const start = Math.max(...[',', ';', '\n', '!', '?', '. '].map(c => all.lastIndexOf(c, at - 1) + 1))
  const endRel = all.slice(at + len).search(/[,;\n!?]|\.(?:\s|$)/)
  const end = endRel < 0 ? all.length : at + len + endRel
  const clause = all.slice(start, at) + ' ' + all.slice(at + len, end), rest = all.slice(at + len, end)
  if (REMOVE_VERB.test(clause) || LESS.test(clause) || ADVERB_NEXT.test(rest) || !itemish(rest)) return 'nicht'
  return 'keine'
}
function steps(note: string, r: Requirements): Step[] {
  const s = verbNegation(note)
    .replace(/(?<![\wäöüß])weder\s+(.+?)\s+noch\s+/gi, 'ohne $1 und ohne ')
    .replace(/(?<![\wäöüß])neither\s+(.+?)\s+nor\s+/gi, 'without $1 and without ')
    .replace(/(?<![\wäöüß])(?:weiter\s+weg|weg\s+vo[mn])(?![\wäöüß])/gi, ' abseits ')   // Lage, keine Verneinung
    .replace(/\s*,\s*(sondern)\s+/gi, ' $1 ')   // „keine Relais, sondern Ventile" ist eine Ersetzung (replacement)
  // nicht am Dezimalkomma teilen („doch 7,4 V", „mit 1,5 A", „50,5x40 mm")
  const hard = s.split(/(\s*(?:(?<!\d),|,(?!\d)|[;\n!?])\s*|\.(?:\s+|$))/)
  const out: Step[] = []
  let normal: Raw[] = []
  const flush = () => { for (const seg of assignModes(normal)) out.push({ kind: 'seg', seg }); normal = [] }
  for (let i = 0; i < hard.length; i += 2) {
    const piece = hard[i].trim()
    if (!piece) continue
    const carry = i > 0 && hard[i - 1].trim() === ','
    const nb = /(?<![\wäöüß])(?:an)?statt(?![\wäöüß])/i.test(piece) ? undefined : notButRemove(piece, r)
    if (nb !== undefined) { normal.push(...splitConj(nb, carry)); continue }
    const rep = replacement(piece)
    if (rep) {
      // das erste Neue ist gewünscht – ein „weg/weniger" eines späteren Teils gilt ihm nicht („kein RS-485 sondern CAN und die LEDs weg")
      const neu = splitConj(rep.neu, false)
      if (neu.length) neu[0].head = true
      flush(); out.push({ kind: 'statt', alt: rep.alt, neu: assignModes(neu) }); continue
    }
    normal.push(...splitConj(piece, carry))
  }
  flush()
  return out
}

// ---------- Einarbeiten ----------

const has = (r: Requirements, k: Feature | Extra) => (r.features as string[]).includes(k) || !!r.extras?.includes(k as Extra)
const clone = (r: Requirements): Requirements => ({ ...r, power: { ...r.power }, counts: { ...r.counts }, board: { ...r.board }, rails: [...r.rails], features: [...r.features], ...(r.extras ? { extras: [...r.extras] } : {}), ...(r.missing ? { missing: [...r.missing] } : {}) })
const addTo = <T>(list: T[] | undefined, v: T): T[] => list?.includes(v) ? list : [...(list ?? []), v]

/** Anzahl setzen; 0 oder weniger nimmt die Funktion bzw. Ergänzung weg. */
function setCount(out: Requirements, ck: CountKey, v: number) {
  const k = COUNT_FEATURE[ck], extra = ck !== 'led' && ck !== 'load' && ck !== 'motor'
  if (v <= 0) {
    if (extra) { out.extras = out.extras?.filter(e => e !== k); delete out.counts[ck] }
    else { out.features = out.features.filter(f => f !== k); out.counts[ck] = 0 }
    return
  }
  if (extra) out.extras = addTo(out.extras, k as Extra); else out.features = addTo(out.features, k as Feature)
  out.counts[ck] = Math.min(Math.round(v), COUNT_MAX[ck])
}

/** Versorgung „USB-C 5 V" – die Vorgabe, wenn nichts anderes genannt ist. */
const usbPower = (r: Requirements) => applyAnswer(r, 'power', 'USB-C (5 V)').power

/**
 * Nimmt weg, was der Satzteil nennt (ohne das Verneinungswort gelesen). alt = Teil eines „statt": nur Funktionen,
 * Ergänzungen und Fehlendes, Mikrocontroller und Versorgung bleiben (das Neue setzt sie).
 */
function removeNamed(r: Requirements, text: string, alt: boolean): Requirements {
  const s = text.replace(NEG_G, ' ')
  const p = parseRequirements(s), pn = parseRequirements(text)
  const out = clone(r)
  // was der Parser erkennt, und was er im Original als ausdrücklich nicht gewünscht meldet („Relais brauchen wir nicht")
  const drop = new Set<string>([...p.req.features, ...(p.req.extras ?? []), ...pn.known.filter(k => k.startsWith('not:')).map(k => k.slice(4))])
  for (const ck of COUNT_KEYS) {
    const k = COUNT_FEATURE[ck]
    if (!drop.has(k) || !has(r, k)) continue
    // „eine LED weg" bei drei LEDs: eine weniger statt alle; „ein Relais weg" ebenso (der Parser zählt „ein Relais" nicht
    // sicher) – „ohne ein Relais" meint keins
    const n = p.known.includes('counts.' + ck) ? p.req.counts[ck] ?? 0 : WEAK.test(s) && !WITHOUT.test(text) ? 1 : undefined, old = r.counts[ck] ?? 0
    setCount(out, ck, !alt && n !== undefined && n < old ? old - n : 0)
    drop.delete(k)
  }
  out.features = out.features.filter(f => !drop.has(f))
  let ex = (out.extras ?? []).filter(e => !drop.has(e))
  if (!ex.includes('signal')) ex = ex.filter(e => e !== 'preamp' && e !== 'sma')
  if (ex.length) out.extras = ex; else delete out.extras
  // „ohne Display", „Display brauch ich doch nicht": der Eintrag „fehlt im Baukasten" fällt weg
  const miss = (out.missing ?? []).filter(m => !p.req.missing?.includes(m))
  if (miss.length) out.missing = miss; else delete out.missing
  if (p.known.includes('rails')) out.rails = out.rails.filter(v => v === 3.3 || !p.req.rails.includes(v))
  if (!alt) {
    // „ohne Akku": Laden fällt weg (oben); war der Akku die Versorgung, gilt USB-C – die Zeile im Änderungsprotokoll zeigt es.
    // „Akku-Laden brauch ich nicht", „ohne Akkustand-Messung" meinen nur die Lade- bzw. Messschaltung, nicht den Akku.
    if (BATTERY.test(s.replace(BATTERY_FUNCTION, ' ')) && (r.power.source === 'battery' || isPack(r.power))) { out.power = usbPower(r); out.features = out.features.filter(f => f !== 'lipo') }
    // „ohne Funk" o. Ä.: WLAN bleibt beim ESP32 an Bord – nur „ohne Mikrocontroller" nimmt ihn weg
    if (MCU_WORD.test(text)) out.mcu = 'none'
  }
  return normalizeRequirements(out)
}

/** Was ein „statt" weggenommen hat: Anzahlen gleicher Art gehen auf das Neue über („statt Relais lieber Ventile" = 2 Ventile). */
interface Ctx { inherit: Set<CountKey>; counts: Requirements['counts'] }

/**
 * Geerbtes Wegnehmen oder Abziehen, das nicht gemeint sein kann: Der Teil sagt „bitte", nennt eine Anzahl von etwas, das
 * der Entwurf nicht hat („2 Taster und die LEDs weg", „ohne Relais, zwei Taster"), oder soll abziehen, ohne etwas Gezähltes
 * aus dem Entwurf zu nennen („Eingangsschutz und eine LED weniger"). Dann gilt der Teil als Wunsch (set).
 */
function inheritedIsPositive(r: Requirements, text: string, mode: Mode): boolean {
  if (/(?<![\wäöüß])(?:bitte|please)(?![\wäöüß])/i.test(text)) return true
  const p = parseRequirements(text.replace(NEG_G, ' '))
  if (COUNT_KEYS.some(ck => p.known.includes('counts.' + ck) && !has(r, COUNT_FEATURE[ck]))) return true
  return mode === 'less' && !COUNT_KEYS.some(ck => has(p.req, COUNT_FEATURE[ck]) && has(r, COUNT_FEATURE[ck]))
}

/** Satzteil setzen, dazuzählen, abziehen, festsetzen oder begrenzen. */
function applySeg(r: Requirements, seg: Seg, ctx?: Ctx): Requirements {
  const mode: Mode = seg.inherited && (seg.mode === 'neg' || seg.mode === 'less') && inheritedIsPositive(r, seg.text, seg.mode) ? 'set' : seg.mode
  if (mode === 'keep') return r
  if (mode === 'neg') return removeNamed(r, seg.text, false)
  const less = mode === 'less'
  // beim Abziehen ohne das Stichwort lesen: „nicht so viele LEDs" verneint für den Parser sonst die LEDs
  const text = seg.text, p = parseRequirements(less ? text.replace(LESS_G, ' ') : text), before = r, out = clone(r)
  const names = namesPart(p)
  // Versorgung nur mit Stichwort dazu („Netzteil", „Akku", „USB", „doch 12 V") oder wenn der Teil sonst nichts nennt.
  // Ein Akku-Wort ohne Spannung oder Zellenzahl ersetzt keinen vorhandenen Akku oder Akkupack („mit Akku-Laden" beim 2S-Pack).
  let powered = false
  const keepPack = p.req.power.source === 'battery' && (before.power.source === 'battery' || isPack(before.power)) && !VOLT.test(text) && !SINGLE_CELL.test(text)
  if (p.known.includes('power') && !less && !keepPack && (SUPPLY_CUE.test(text) || VOLT_CUE.test(text) || !names)) { out.power = { ...p.req.power }; powered = true }
  // vom Akku auf Netzteil/USB: der Laderegler fällt weg (sonst sperrt der MCP73831 bei mehr als 6 V den Plan)
  if (powered && before.power.source === 'battery' && out.power.source !== 'battery' && !CHARGE.test(text)) out.features = out.features.filter(f => f !== 'lipo')
  if (!less) {
    for (const f of p.req.features) if (f !== 'lipo' || CHARGE.test(text) || (powered && out.power.source === 'battery')) out.features = addTo(out.features, f)
    for (const e of p.req.extras ?? []) out.extras = addTo(out.extras, e)
    for (const m of p.req.missing ?? []) out.missing = addTo(out.missing, m)
    if (p.known.includes('mcu')) {
      // ein gewünschter Controller ohne Baustein, der im Nachtrag ersetzt wird, bleibt als nicht umgesetzter Wunsch vermerkt
      if (before.mcu !== 'none' && !isAvailable(before.mcu) && p.req.mcu !== before.mcu) out.mcuWish = before.mcuWish ?? before.mcu
      out.mcu = p.req.mcu
    }
    if (p.known.includes('switchSide') && p.req.switchSide) out.switchSide = p.req.switchSide
    if (p.known.includes('pwm')) out.pwm = true
  }
  // Anzahlen
  for (const ck of COUNT_KEYS) {
    const k = COUNT_FEATURE[ck]
    if (!has(p.req, k)) continue
    let n = p.known.includes('counts.' + ck) ? p.req.counts[ck] ?? 0 : undefined
    if (n === undefined && mode !== 'set' && WEAK.test(text)) n = 1
    const had = has(before, k), old = had ? before.counts[ck] ?? 0 : 0
    // vorwärts geerbtes Dazuzählen/Abziehen ohne Zahl bei „die Pumpen", „je Pumpe": ein Rückbezug, kein weiteres Stück
    // („2 Pumpen dazu, 1 A je Pumpe", „noch 2 Relais, die Pumpen brauchen 1 A", „2 Pumpen dazu, die Pumpen brauchen auch 1 A").
    // Mit „auch" bei etwas anderem als davor übernimmt der Teil die Wirkung ausdrücklich: „noch ein Relais, die LEDs auch" – die
    // LEDs ändern sich ebenso.
    const ref = seg.inherited && !seg.back && n === undefined && (mode === 'more' || mode === 'less') && REF.test(text)
      && (!ALSO.test(text) || (seg.prev !== undefined && has(parseRequirements(seg.prev).req, k)))
    let v: number | undefined
    if (ref) v = had ? old : mode === 'more' ? p.req.counts[ck] || undefined : undefined
    // ohne Zahl eins mehr – war es noch nicht da, gilt die Lesart des Parsers („Motoren dazu" = 2, „Eingänge dazu" = 4)
    else if (mode === 'more') v = had ? old + (n ?? 1) : n ?? (p.req.counts[ck] || 1)
    else if (mode === 'less') v = had ? old - (n ?? 1) : undefined
    else if (mode === 'only') v = n
    else if (mode === 'cap') { const c = n !== undefined && BELOW.test(text) ? n - 1 : n; v = c === undefined ? undefined : had ? Math.min(old, c) : c }
    else if (mode === 'min') { const c = n !== undefined && ABOVE.test(text) ? n + 1 : n; v = c === undefined ? undefined : had ? Math.max(old, c) : c }
    else v = n ?? (ctx?.inherit.has(ck) ? ctx.counts[ck] : had ? old : p.req.counts[ck] || undefined)
    if (v !== undefined) setCount(out, ck, v)
  }
  // Zahl der LED-Streifen und ihrer LEDs, wenn der Nachtrag sie nennt
  if (!less) for (const key of ['strip', 'pixel'] as const) if (p.known.includes('counts.' + key) && p.req.counts[key]) out.counts = { ...out.counts, [key]: p.req.counts[key] }
  if (!less) for (const key of ['anaRange', 'ntcR', 'stepperType', 'stepperCurrent'] as const) if (p.known.includes(key)) Object.assign(out, { [key]: p.req[key] })
  if (p.known.includes('motorVoltage')) out.motorVoltage = p.req.motorVoltage
  if (p.known.includes('motorCurrent') && !less) takeMotorAmps(out, p.req)
  if (p.known.includes('loadVoltage') && !less) out.loadVoltage = p.req.loadVoltage
  // „Trafo 24 V AC" im Nachtrag hält den Plan an wie im Auftrag; eine neue Gleichspannungsquelle löst das auf
  if (p.known.includes('acInput') && !less) out.acInput = p.req.acInput; else if (powered) delete out.acInput
  // Strom je Last: ausdrücklich genannt gilt (beim Dazunehmen nie kleiner als bisher); die Annahme „Relaisspule 0,2 A"
  // nur, wenn es vorher keine Lasten gab
  const amp = AMP.test(text)
  if (p.known.includes('loadCurrent') && p.req.loadCurrent !== undefined && !less && out.features.includes('load')) {
    if (amp) out.loadCurrent = mode === 'more' && has(before, 'load') && before.loadCurrent !== undefined ? Math.max(before.loadCurrent, p.req.loadCurrent) : p.req.loadCurrent
    else if (!has(before, 'load')) out.loadCurrent = p.req.loadCurrent
  }
  // Ventile, Pumpen, Lüfter … statt oder neben Relais: der angenommene Spulenstrom gilt nicht mehr (der Plan rechnet dann mit 0,5 A);
  // „Relais für die Pumpen" schaltet die Pumpe über das Relais – an der Platine bleibt die Spule
  if (!amp && !less && has(p.req, 'load') && NONRELAY.test(text.replace(RELAY_FOR, ' ')) && out.loadCurrent !== undefined && out.loadCurrent <= 0.2) delete out.loadCurrent
  if (p.req.relayAmps !== undefined && !less) { out.relayAmps = p.req.relayAmps; out.loadCurrent = 0.2 }
  if (p.req.board.w && p.req.board.h && (BOARD_CUE.test(text) || !names)) out.board = { ...out.board, w: p.req.board.w, h: p.req.board.h }
  if (p.req.board.layers && p.known.includes('board')) out.board = { ...out.board, layers: p.req.board.layers }
  if (p.known.includes('qty')) out.qty = p.req.qty
  if (p.known.includes('rails') && RAIL_CUE.test(text)) out.rails = [...new Set([...out.rails, ...p.req.rails])]
  // „OLED über I2C": ein I²C-Display passt an den I²C-Stecker – der Eintrag „Display fehlt" fällt weg, wie im Parser
  if (!less && p.req.features.includes('i2c') && out.features.includes('i2c') && out.missing?.some(m => m.startsWith('Display'))) {
    const miss = out.missing.filter(m => !m.startsWith('Display'))
    if (miss.length) out.missing = miss; else delete out.missing
  }
  return normalizeRequirements(out)
}

/**
 * Nachtrag in die Anforderungen einarbeiten. Liefert die neuen Anforderungen – unverändert, wenn nichts erkannt wurde.
 */
export function reviseRequirements(req: Requirements, note: string): Requirements {
  let r = req
  for (const st of steps(note, req)) {
    if (st.kind === 'seg') { r = applySeg(r, st.seg); continue }
    const before = r, pa = parseRequirements(st.alt)
    const keys = new Set(COUNT_KEYS.filter(ck => has(pa.req, COUNT_FEATURE[ck])))
    // „statt 2 Relais lieber 3": nur die Anzahl ändert sich; „statt 24 V lieber 12": nur die Spannung
    // „nicht alle LEDs weg sondern nur 2 und noch ein Taster": ist nur das erste Neue eine Zahl, gilt sie dem Alten – die Teile
    // dahinter wirken für sich
    const all = numberOnly(st.neu.map(s => s.text).join(' '))
    const n = all ?? (st.neu.length > 1 && (keys.size || VOLT.test(st.alt)) ? numberOnly(st.neu[0].text) : undefined)
    if (n !== undefined && st.neu.length) {
      const out = clone(r)
      if (keys.size) { for (const ck of keys) setCount(out, ck, n); r = normalizeRequirements(out) }
      else if (VOLT.test(st.alt) && n > 0) r = applyAnswer(r, 'power', `${n} V`)
      if (all === undefined) for (const s of st.neu.slice(1)) r = applySeg(r, s)
      continue
    }
    if (!st.neu.length) continue   // „statt Relais" ohne Neues: nichts raten
    for (const a of splitConj(st.alt, false)) r = removeNamed(r, a.text, true)
    const ctx: Ctx = { inherit: keys, counts: before.counts }
    for (const s of st.neu) r = applySeg(r, s, ctx)
  }
  return normalizeRequirements(r)
}

// ---------- Änderungen zeigen ----------

const de = (v: number) => String(Math.round(v * 100) / 100).replace('.', ',')
const r1 = (v: number) => Math.round(v * 10) / 10
/** Akkupack aus mehreren Zellen (Bereich leer 75 % bis voll 4,2/3,7 der Nennspannung) statt Netzteil (±10 %)? */
function isPack(pw: Requirements['power']): boolean {
  if (pw.source !== 'dc') return false
  const vn = pw.vMax / 1.1, vb = pw.vMax / LIION_FULL
  return !(Math.abs(pw.vMin - vn * 0.9) <= 0.15) && Math.abs(pw.vMin - vb * 0.75) <= 0.15
}
/** Versorgung in Worten: „USB-C 5 V", „Li-Ion-Zelle", „Netzteil 24 V", „Akkupack 7,4 V", sonst der Bereich. */
export function supplyText(pw: Requirements['power']): string {
  if (pw.source === 'usb') return 'USB-C 5 V'
  if (pw.source === 'battery') return 'Li-Ion-Zelle'
  const vn = pw.vMax / 1.1
  if (Math.abs(pw.vMin - vn * 0.9) <= 0.15) return `Netzteil ${de(r1(vn))} V`
  if (isPack(pw)) return `Akkupack ${de(r1(pw.vMax / LIION_FULL))} V`
  return `Gleichspannung ${de(pw.vMin)}–${de(pw.vMax)} V`
}
const railText = (r: Requirements) => [...r.rails].sort((a, b) => b - a).map(v => `${de(v)} V`).join(' + ')
/** Kurzname eines „fehlt im Baukasten"-Satzes („Display", „Netzspannung (230/400 V)"). */
const missingLabel = (m: string) => m.split(':')[0].trim()

/** Was sich zwischen zwei Anforderungen geändert hat – als kurze Zeilen für Log und Rückfrage. */
export function diffRequirements(a: Requirements, b: Requirements): string[] {
  const out: string[] = []
  if (a.power.source !== b.power.source || Math.abs(a.power.vMax - b.power.vMax) > 0.05 || Math.abs(a.power.vMin - b.power.vMin) > 0.05) out.push(`Versorgung: ${supplyText(a.power)} → ${supplyText(b.power)}`)
  if (railText(a) !== railText(b)) out.push(`Spannungen auf der Platine: ${railText(a)} → ${railText(b)}`)
  if (a.mcu !== b.mcu) out.push(b.mcu === 'none' ? `− ${controllerShort(a.mcu)} (ohne Mikrocontroller)` : a.mcu === 'none' ? `+ ${controllerShort(b.mcu)}` : `Mikrocontroller: ${controllerShort(a.mcu)} → ${controllerShort(b.mcu)}${isAvailable(b.mcu) ? '' : ' (noch nicht baubar)'}`)
  const side = (r: Requirements) => (r.switchSide ?? 'low') === 'high' ? 'Plus (High-Side)' : 'Minus (Low-Side)'
  if (b.features.includes('load') && a.features.includes('load') && (a.switchSide ?? 'low') !== (b.switchSide ?? 'low')) out.push(`Lasten schalten: ${side(a)} → ${side(b)}`)
  if (!!a.pwm !== !!b.pwm && b.features.includes('load')) out.push(b.pwm ? '+ PWM-Dimmen der Lastausgänge' : '− PWM-Dimmen')
  const n = (r: Requirements, k: Feature | Extra) => { const c = COUNT_KEYS.find(x => COUNT_FEATURE[x] === k); const v = c ? r.counts[c] ?? 0 : 0; return v > 0 ? `${v} ` : '' }
  for (const f of b.features) if (!a.features.includes(f)) out.push(`+ ${n(b, f)}${FEATURE_NAMES[f]}`)
  for (const f of a.features) if (!b.features.includes(f)) out.push(`− ${FEATURE_NAMES[f]}`)
  for (const e of b.extras ?? []) if (!a.extras?.includes(e)) out.push(`+ ${n(b, e)}${EXTRA_NAMES[e]}`)
  for (const e of a.extras ?? []) if (!b.extras?.includes(e)) out.push(`− ${EXTRA_NAMES[e]}`)
  const label: Record<CountKey, string> = { led: 'Status-LEDs', load: 'Lastausgänge', motor: 'Motoren', input: 'Eingänge', button: 'Taster', pixel: 'LEDs am Streifen', ...io(id => EXTRA_NAMES[id]) }
  for (const c of COUNT_KEYS) {
    const x = a.counts[c] ?? 0, y = b.counts[c] ?? 0
    if (x !== y && x > 0 && y > 0) out.push(`${label[c]}: ${x} → ${y}`)
  }
  if ((a.loadCurrent ?? 0) !== (b.loadCurrent ?? 0)) {
    if (b.loadCurrent) out.push(`Strom je Last: ${de(b.loadCurrent)} A`)
    else if (b.features.includes('load')) out.push(`Strom je Last: ${de(a.loadCurrent!)} A → nicht angegeben (geplant mit 0,5 A)`)
  }
  // auch eine Angabe, die wegfällt, ist eine Änderung – sonst baut der Entwurf anders, ohne dass es jemand liest
  if (a.extras?.includes('ana_in') && b.extras?.includes('ana_in') && (a.anaRange ?? 3.3) !== (b.anaRange ?? 3.3)) out.push(`Bereich der Analogeingänge: 0–${de(b.anaRange ?? 3.3)} V`)
  if (a.extras?.includes('ntc_in') && b.extras?.includes('ntc_in') && (a.ntcR ?? 10000) !== (b.ntcR ?? 10000)) out.push(`NTC-Fühler: ${(b.ntcR ?? 10000) / 1000} kΩ`)
  if (a.extras?.includes('stepper') && b.extras?.includes('stepper') && (a.stepperType !== b.stepperType || a.stepperCurrent !== b.stepperCurrent)) out.push(`Schrittmotortreiber: ${b.stepperType ?? 'DRV8825'}${b.stepperCurrent ? `, ${de(b.stepperCurrent)} A je Phase` : ''}`)
  if ((a.motorVoltage ?? 0) !== (b.motorVoltage ?? 0) && b.features.includes('motor')) out.push(b.motorVoltage ? `Motorspannung: ${de(b.motorVoltage)} V` : `Motorspannung: ${de(a.motorVoltage!)} V → nicht angegeben (die Motoren laufen aus dem Eingang)`)
  if ((a.motorCurrent ?? 0) !== (b.motorCurrent ?? 0) && b.features.includes('motor')) out.push(b.motorCurrent ? `Strom je Motor: ${de(b.motorCurrent)} A` : `Strom je Motor: ${de(a.motorCurrent!)} A → nicht angegeben`)
  if (a.acInput !== b.acInput) out.push(b.acInput === undefined ? '− Wechselspannung am Eingang (jetzt Gleichspannung)' : `+ Wechselspannung am Eingang${b.acInput ? ` (${de(b.acInput)} V AC)` : ''} – noch nicht baubar`)
  if ((a.loadVoltage ?? 0) !== (b.loadVoltage ?? 0) && b.features.includes('load')) out.push(b.loadVoltage ? `Spannung der Lasten: ${de(b.loadVoltage)} V` : `Spannung der Lasten: ${de(a.loadVoltage!)} V → nicht angegeben (Eingangsspannung)`)
  if (a.qty !== b.qty) out.push(`Stückzahl: ${a.qty} → ${b.qty}`)
  if ((a.board.layers ?? 2) !== (b.board.layers ?? 2)) out.push(`Lagen: ${a.board.layers ?? 2} → ${b.board.layers ?? 2}`)
  if ((a.board.w ?? 0) !== (b.board.w ?? 0) || (a.board.h ?? 0) !== (b.board.h ?? 0)) {
    const size = (x: Requirements['board']) => x.w || x.h ? `${x.w ? de(x.w) : 'offen'} × ${x.h ? de(x.h) : 'offen'} mm` : ''
    out.push(size(b.board) ? `Platinengröße: ${size(b.board)}` : `Platinengröße: ${size(a.board)} → nicht vorgegeben (richtet sich nach den Bauteilen)`)
  }
  for (const m of b.missing ?? []) if (!a.missing?.includes(m)) out.push(`noch nicht baubar: ${m}`)
  for (const m of a.missing ?? []) if (!b.missing?.includes(m)) out.push(`− ${missingLabel(m)} (war noch nicht baubar, entfällt)`)
  return out
}

// ---------- Chat: Änderung oder Frage? ----------

const QUESTION_START = /^(?:warum|wieso|weshalb|was|wie|welche[rsnm]?|wo|wann|wozu|wofür|woran|womit|wieviel\w*|erklär\w*|kannst du mir sagen|why|what|how|which|where|when)(?![\wäöüß])/i
/** Ja/Nein-Frage ohne Fragezeichen: Verb vorn, gleich danach das Subjekt („Brauche ich …", „Soll ich …", „Geht das …"). */
const YES_NO = /^(?:brauch\w*|soll\w*|muss|müsste|kann|könnte|würde|wäre|ist|sind|gibt|geht|hat|haben|reicht|passt|funktioniert|lohnt|macht|bringt|does|do|is|are|can|should)\s+(?:ich|man|es|das|der|die|den|dem|wir|du|sie|er|it|i|we|you|this|that)(?![\wäöüß])/i
const CHANGE_WORD = words('noch|zusätzlich\\w*|doch|statt|anstatt|lieber|änder\\w*|mach\\w*|füg\\w*|ergänz\\w*|entfern\\w*|ohne|kein\\w*|weg|(?:he)?raus(?:nehm|nimm|genommen|mach|gemacht|werf|wirf|geworfen|lass|gelassen)\\w*|(?:he)?raus|weglass\\w*|wegnehm\\w*|streich\\w*|lösch\\w*|umstell\\w*|ersetz\\w*|tausch\\w*|weniger|nur|soll\\w*|will|möchte|brauch\\w*|hätte|dazu\\w*|einbau\\w*|hinzu\\w*|nimm|setz\\w*|bau\\w*|plus|weitere[nrsm]?|unnötig|überflüssig')
/** Starke Änderungswörter: Mit ihnen bleibt es eine Änderung, auch wenn Lage- oder Farbwörter vorkommen („noch eine rote LED"). */
const STRONG_WORD = words('noch|zusätzlich\\w*|weitere[nrsm]?|dazu\\w*|hinzu\\w*|ergänz\\w*|einbau\\w*|ohne|kein\\w*|weg|(?:he)?raus(?:nehm|nimm|genommen|mach|gemacht|werf|wirf|geworfen|lass|gelassen)\\w*|(?:he)?raus|entfern\\w*|statt|anstatt|weniger|streich\\w*|lösch\\w*|weglass\\w*|wegnehm\\w*|ersetz\\w*|tausch\\w*|umstell\\w*')
/**
 * Wünsche an Layout und Aussehen – die ändern nicht die Anforderungen („Leiterbahnen breiter", „LED soll rot leuchten").
 * „Drehzahl", „Drehgeber" sind Messaufgaben, „Drehstrom" ist Netzspannung, „Leuchten" als Hauptwort ist eine Last – nur das
 * Verb am Ende zählt, und nicht hinter einer Zahl oder einem Artikel („Ich möchte zwei Leuchten").
 */
const LAYOUT_WORD = words(`leiterbahn\\w*|bahnen|rout\\w*|verleg\\w*|breiter|schmaler|dicker|dünner|abst[aä]nd\\w*|platzier\\w*|verschieb\\w*|dreh(?!zahl|geber|encoder|impuls|strom)\\w*|links|rechts|oben|unten|rand\\w*|ecken?|unterseite|oberseite|silk\\w*|bestückungsdruck|beschrift\\w*|farbe\\w*|rot|rote[nrms]?|grün\\w*|blau\\w*|gelb\\w*|weiß\\w*|leuchtet|(?<!(?<![\\wäöüß])(?:\\d+|${NUM_ALTS}|die|den|der|das|meine?\\w*|keine?\\w*|mehrere|paar|viele|beide\\w*)\\s+)leuchten(?=\\s*[.!]*\\s*$)|blink\\w*|position\\w*|näher|abseits`)

/**
 * Klingt der Text nach einer Änderung am Entwurf (statt nach einer Frage)? Für den Chat: Dann bietet er an,
 * den Nachtrag einzuarbeiten. Braucht ein erkanntes Merkmal und ein Änderungswort.
 */
export function looksLikeChange(text: string): boolean {
  const t = text.trim().replace(/(?<![\wäöüß])(?:weiter\s+weg|weg\s+vo[mn])(?![\wäöüß])/gi, ' abseits ')
  if (!t || /\?\s*$/.test(t) || QUESTION_START.test(t) || YES_NO.test(t)) return false
  if (!CHANGE_WORD.test(t)) return false
  if (LAYOUT_WORD.test(t) && !STRONG_WORD.test(t)) return false
  const p = parseRequirements(t.replace(NEG_G, ' '))
  return p.known.some(k => k !== 'name' && !k.startsWith('not:')) || !!p.req.extras?.length || p.req.features.length > 0 || !!p.req.missing?.length
}

// ---------- Sprachmodell ----------

/**
 * Schema für die Deutung eines Nachtrags durch ein Sprachmodell: REQUIREMENTS_SCHEMA plus Ergänzungen (extras),
 * „fehlt im Baukasten" (missing) und die Anzahlen der Eingänge und Taster – genau das, was revisePrompt verlangt.
 * Lokale Server erzwingen das Schema als Grammatik; ohne diese Felder könnte das Modell sie gar nicht ausgeben.
 */
export const REVISE_SCHEMA: object = (() => {
  const base = REQUIREMENTS_SCHEMA as { type: string; properties: Record<string, object>; required: string[] }
  const counts = base.properties.counts as { type: string; properties: Record<string, object>; required: string[] }
  return {
    ...base,
    properties: {
      ...base.properties,
      counts: {
        ...counts,
        properties: {
          ...counts.properties,
          input: { type: 'integer', minimum: 0, maximum: INPUT_MAX, description: 'Optokoppler-Eingänge (nur mit extras "inputs")' },
          button: { type: 'integer', minimum: 0, maximum: BUTTON_MAX, description: 'Taster (nur mit extras "button")' }
        }
      },
      extras: { type: 'array', items: { type: 'string', enum: EXTRAS }, description: 'gewählte Ergänzungen aus dem Baukasten' },
      missing: { type: 'array', items: { type: 'string' }, description: 'Gewünschtes, das der Baukasten nicht bauen kann – je ein Satz' }
    },
    required: [...new Set([...base.required, 'extras', 'missing'])]   // missing steht schon in der Grundform – doppelt wäre das Schema ungültig
  }
})()

/**
 * Antwort des Modells auf revisePrompt säubern: wie coerceRequirements, aber die Liste missing des Modells gilt ganz
 * (ein Nachtrag darf „ohne Display" auch einen Eintrag entfernen – der Nutzer bestätigt die Änderung). Name und Satz
 * des Nutzers bleiben die des Entwurfs.
 */
export function coerceRevision(raw: unknown, fallback: Requirements): Requirements {
  const r = coerceRequirements(raw, fallback, { missing: 'replace' })
  return { ...r, name: fallback.name, summary: fallback.summary }
}

/** Aufgabe für ein Sprachmodell, wenn der Parser im Nachtrag nichts erkennt: vollständige geänderte Anforderungen als JSON. */
export function revisePrompt(req: Requirements, note: string): string {
  const { summary: _s, ...rest } = req
  return [
    'Du bist Entwicklungsingenieur für Elektronik. Unten stehen die aktuellen Anforderungen einer Leiterplatte (JSON) und ein Änderungswunsch des Kunden.',
    'Gib die vollständigen Anforderungen nach der Änderung als JSON nach dem Schema aus. Ändere nur, was der Wunsch verlangt; alles andere bleibt genau gleich.',
    `extras (Ergänzungen) kennt nur diese Werte: ${EXTRAS.join(', ')} (${EXTRAS.map(e => `${e} = ${EXTRA_NAMES[e]}`).join(', ')}).`,
    `Anzahlen: counts.input = Optokoppler-Eingänge (1–${INPUT_MAX}, nur mit extras "inputs"), counts.button = Taster (1–${BUTTON_MAX}, nur mit extras "button").`,
    'Kann der Baukasten etwas nicht (z. B. Display, Audio, Netzspannung), trage es als Satz in missing ein, statt etwas Ähnliches zu wählen. Fällt ein solcher Wunsch weg („ohne Display"), nimm ihn aus missing heraus.',
    '',
    `Aktuelle Anforderungen: ${JSON.stringify({ ...rest, extras: rest.extras ?? [], missing: rest.missing ?? [] })}`,
    `Änderungswunsch: ${note}`,
    '',
    `Schema: ${JSON.stringify(REVISE_SCHEMA)}`,
    'Gib nur das JSON aus.'
  ].join('\n')
}
