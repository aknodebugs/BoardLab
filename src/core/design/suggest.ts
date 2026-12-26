// Mitdenken beim Entwurf: Nach dem Klären der Anforderungen schlägt der Entwurf passende Ergänzungen vor – mit Begründung
// für diesen Auftrag, Mehrwert, „wann weglassen" und den ungefähren Mehrkosten. Die Regeln hier sind fest (welche Ergänzung
// passt zu welcher Art Gerät); ein Sprachmodell darf aus denselben Kandidaten weitere empfehlen und Ideen nennen, aber
// keine Bausteine erfinden. Die Kosten kommen aus dem Unterschied der beiden Pläne (mit und ohne Ergänzung) und den
// JLC-Preisen der Bibliothek – also aus genau den Bauteilen, die gebaut würden.
import { fpArea, planDesign, vsenseDesign } from './plan'
import { preampGain, PTC_MARGIN, ptcMax, signalSensitivity } from './extras'
import { applyAnswer, EXTRAS, type Extra, type Requirements } from './requirements'
import { reviseRequirements } from './revise'
import { controllerShort, isAvailable } from './controllers'
import { JLC_PART_PRICES } from './prices.gen'
import { JLC_PRICES } from '../export/price'

export type SuggestGroup = 'Schutz' | 'Signal' | 'Messen' | 'Bedienung' | 'Genauigkeit' | 'Später'
export interface SuggestCost {
  /** Bauteile und Lötstellen je Platine in US-Dollar (bei Hinweisen: untere Grenze des Richtwerts) */
  perBoard: number
  /** nur Hinweise: obere Grenze des Richtwerts */
  perBoardHi?: number
  /** einmalig: Rüstgebühr der JLC-Bestückung für neue Extended-Teile (3 $ je Teil; Basic und Preferred kosten keine) */
  oneTime: number
  parts: number
  /** zusätzliche Platinenfläche in mm² (Bauteile × 2,5 für Abstand und Leitungen) */
  area: number
  /** kurze Aufschlüsselung */
  detail: string
  /** Preise teils geschätzt (Teil ohne geprüfte LCSC-Nummer oder Richtwert) */
  estimated: boolean
}
export interface Suggestion {
  /** Ergänzung (Extra), 'led' / 'i2c' (Funktion) oder 'hint:…' (ohne Baustein, nur vormerken) */
  id: string
  kind: 'extra' | 'feature' | 'hint'
  title: string
  group: SuggestGroup
  /** warum für diesen Auftrag */
  why: string
  /** was es bringt */
  value: string
  /** wann man es weglassen kann */
  skip: string
  /**
   * Mehrkosten – ohne Überschneidung: Bei Ergänzungen mit Voraussetzung (requires) nur das, was zur Voraussetzung dazukommt;
   * bei der Voraussetzung nur sie selbst, ohne die von ihr abhängigen. Die Summe der angehakten Kosten (samt Voraussetzungen)
   * ist so die Summe der ganzen Auswahl.
   */
  cost: SuggestCost
  /** Kennungen der Vorschläge, ohne die dieser nicht gebaut werden kann (z. B. Vorverstärker und SMA-Buchse → 'signal') */
  requires?: string[]
  /** vorab angehakt */
  recommended: boolean
  /** hat der Nutzer selbst genannt */
  asked?: boolean
  /** Herkunft der Empfehlung */
  by?: 'regel' | 'modell'
}
export interface SuggestResult { list: Suggestion[]; ideas: string[]; topics: string[] }

// ---------- Kosten ----------

const EXT_FEE = JLC_PRICES.extendedFee
/** Schätzpreise (US-Dollar) für Teile ohne Eintrag in der Preistabelle. */
const EST: [RegExp, number][] = [
  [/74LVC1G14/, 0.08], [/Polyfuse/, 0.12], [/Conn_Coaxial/, 0.9], [/SW_Push/, 0.06], [/LTV-817/, 0.08],
  [/ESP32-S3/, 3.5], [/DRV8833/, 0.9], [/MCP73831/, 0.45], [/CH340/, 0.45], [/USB_C/, 0.25]
]
/** Lötstellen je Gehäuse (SMD), grob – die Gebühr je Stelle ist ohnehin klein. */
const JOINTS: [RegExp, number][] = [[/SOT-23-5/, 5], [/SOT-23/, 3], [/SMDIP-4/, 4], [/HTSSOP-16/, 17], [/SOIC-8/, 8], [/SOT-223/, 4], [/B3U/, 2], [/_0603_|_0805_|_1206_|SOD-123|D_SMA|1812/, 2]]
/**
 * Stückpreis für die Bestellmenge (Staffel: höchste Stufe, deren Mindestmenge erreicht ist). preferred = JLC „Preferred
 * Extended": bei der Economic-Bestückung ohne Rüstgebühr wie Basic.
 */
export function unitPrice(lcsc: string | undefined, count: number): { usd: number; basic: boolean; preferred: boolean; known: boolean } | undefined {
  const p = lcsc ? JLC_PART_PRICES[lcsc] : undefined
  if (!p) return undefined
  let usd = p.tiers[0][1]
  for (const [n, v] of p.tiers) if (count >= n) usd = v
  return { usd, basic: p.basic, preferred: !p.basic && !!p.preferred, known: true }
}
type PartRow = { symbol: string; value: string; footprint: string; lcsc?: string }
const isConn = (p: PartRow) => /TerminalBlock|PinHeader|SMA_Amphenol|USB_C/.test(p.footprint)
// Steckverbinder ohne Wert vergleichen – ihr „Wert" sind die Netznamen, die sich mit einer Ergänzung umbenennen können
const partKey = (p: PartRow) => `${p.symbol}|${isConn(p) ? '' : p.value}|${p.footprint}|${p.lcsc ?? ''}`
/** Was ein Plan mehr hat als der andere – Teile als Multimenge verglichen. */
function diffParts(base: PartRow[], next: PartRow[]): PartRow[] {
  const left = new Map<string, number>()
  for (const p of base) left.set(partKey(p), (left.get(partKey(p)) ?? 0) + 1)
  const out: PartRow[] = []
  for (const p of next) { const k = partKey(p), n = left.get(k) ?? 0; if (n > 0) left.set(k, n - 1); else out.push(p) }
  return out
}
const HAND: [RegExp, string][] = [[/TerminalBlock/, 'Schraubklemme'], [/PinHeader/, 'Stiftleiste'], [/SMA_Amphenol/, 'SMA-Buchse']]
/** Stückpreis eines Teils ohne Preistabelle (Schätzung). */
function estimate(p: PartRow): number {
  const t = /Screw_Terminal_01x0?(\d+)/.exec(p.symbol), h = /Conn_01x0?(\d+)/.exec(p.symbol)
  return t ? 0.12 * +t[1] : h ? 0.02 * +h[1] : EST.find(([re]) => re.test(p.symbol + ' ' + p.value))?.[1] ?? 0.05
}
/** Mehrkosten einer Änderung der Anforderungen: zusätzliche minus entfallende Teile je Platine, Rüstgebühr, Fläche. */
export function costOf(base: Requirements, next: Requirements): SuggestCost {
  const rows = (r: Requirements) => planDesign(r).blocks.flatMap(b => b.block.parts as PartRow[])
  const before = rows(base), after = rows(next)
  const add = diffParts(before, after), gone = diffParts(after, before)
  const have = new Set(before.map(p => p.lcsc).filter(Boolean))
  const qty = Math.max(1, base.qty)
  let estimated = false
  // Klasse bei JLC: basic / preferred (Preferred Extended) aus dem Sortiment; was dort fehlt oder keine Nummer hat, ist Extended
  const price = (p: PartRow, list: PartRow[]): { usd: number; cls: 'basic' | 'preferred' | 'extended' } => {
    const u = unitPrice(p.lcsc, qty * list.filter(q => partKey(q) === partKey(p)).length)
    if (u) return { usd: u.usd, cls: u.basic ? 'basic' : u.preferred ? 'preferred' : 'extended' }
    estimated = true
    return { usd: estimate(p), cls: 'extended' }
  }
  const joints = (p: PartRow) => isConn(p) ? 0 : JOINTS.find(([re]) => re.test(p.footprint))?.[1] ?? 2
  let usd = 0, area = 0, j = 0
  const extended = new Set<string>(), preferred = new Set<string>(), loaded = new Set<string>(), byHand = new Set<string>()
  for (const p of add) {
    const u = price(p, add)
    usd += u.usd; area += fpArea(p.footprint) * 2.5; j += joints(p)
    const h = HAND.find(([re]) => re.test(p.footprint))
    const key = p.lcsc ?? p.symbol + '|' + p.value
    if (h) byHand.add(h[1])
    else if (u.cls === 'preferred') preferred.add(key)
    // Extended: je Teil einmal, nur maschinell bestückte – und nur, wenn dieselbe Nummer nicht schon bestückt wird
    else if (u.cls === 'extended') (p.lcsc && have.has(p.lcsc) ? loaded : extended).add(key)
  }
  for (const p of gone) { usd -= price(p, gone).usd; area -= fpArea(p.footprint) * 2.5; j -= joints(p) }
  const perBoard = Math.round((usd + j * JLC_PRICES.joint) * 1000) / 1000
  const smd = add.filter(p => !HAND.some(([re]) => re.test(p.footprint))).length
  const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`
  const detail = [
    add.length ? `+${n(add.length, 'Bauteil', 'Bauteile')}` : '',
    gone.length ? `${n(gone.length, 'Bauteil entfällt', 'Bauteile entfallen')}` : '',
    extended.size ? `${n(extended.size, 'Extended-Teil', 'Extended-Teile')} (einmalig je ${EXT_FEE} $ Rüstgebühr bei der Bestückung)` : '',
    preferred.size ? `${n(preferred.size, 'Preferred-Teil', 'Preferred-Teile')} (keine Rüstgebühr)` : '',
    loaded.size ? `${n(loaded.size, 'Extended-Teil', 'Extended-Teile')} schon bestückt (keine neue Rüstgebühr)` : '',
    smd && !extended.size && !preferred.size && !loaded.size ? 'nur JLC-Basic-Teile' : '',
    byHand.size ? `von Hand zu löten: ${[...byHand].join(', ')}` : ''
  ].filter(Boolean).join(' · ') || 'kein zusätzliches Bauteil'
  return { perBoard, oneTime: extended.size * EXT_FEE, parts: add.length - gone.length, area: Math.round(area), detail, estimated }
}
const hintCost = (lo: number, hi: number, detail: string): SuggestCost => ({ perBoard: lo, perBoardHi: hi, oneTime: EXT_FEE, parts: 0, area: 0, detail, estimated: true })

// ---------- Art des Geräts ----------

/** Frequenzangabe im Text: Wert in MHz; measure = steht bei einem Wort fürs Messen/Zählen (nicht nur irgendeine Zahl mit Hz). */
interface FreqMention { mhz: number; measure: boolean }
const F_UNIT: Record<string, number> = { hz: 1e-6, khz: 1e-3, mhz: 1, ghz: 1000 }
// Wörter samt Bindestrich-Komposita („WLAN-Signal", „CPU-Takt", „433-MHz-Funkmodul") werden als Ganzes eingeordnet:
// Ein Wortteil fürs Messen macht aus einem Wort für Funk, PWM oder Prozessortakt keine Messaufgabe.
const F_WORD = /[a-zäöüß0-9]+(?:-[a-zäöüß0-9]+)*/g
/** Messen/Zählen als Zweck – gilt auch im Kompositum („Funkfrequenzzähler", „PWM-Eingang", „Takteingang"). */
const F_STRONG = /mess|zähl|count|measur|eingang|input|tacho|drehzahl|erfass/
/** Klingt nach Messen, gehört aber oft zu Funk, PWM oder Takt („WLAN-Signal", „Taktfrequenz", „PWM-Pulse", „bis"). */
const F_WEAK = /signal|frequen|bereich|range|impuls|puls|^bis$|^up-to$/
/** Zeitbasis: Referenz, Quarz, TCXO – auch als „Referenzeingang" kein Messbereich. */
const F_TIMEBASE = /referenz|reference|zeitbasis|quarz|crystal|xtal|tcxo|ocxo/
/** … davon ein Schwinger als Bauteil (Quarz, Quarzoszillator, TCXO): wird er gemessen, dann seine Frequenz – nicht Referenz, Zeitbasis. */
const F_OSC = /quarz|crystal|xtal|tcxo|ocxo/
/** Funk (WLAN 2,4 GHz, 433/868 MHz), PWM, Prozessortakt („Takt", „CPU-Takt", „Taktfrequenz", „Dual-Core" – nicht „Kontakt", „Taktsignal"). */
const F_RADIO = /w-?lan|wi-?fi|bluetooth|lora|zigbee|mobilfunk|nb-?iot|funk(?!tion)|sender|transmitter|(?:^|-)(?:ble|ism|lte|gsm|band)(?:-|$)/
const F_PWM = /pwm|dimm/
const F_CLOCK = /cpu|prozessor|getaktet|taktet|(?:^|-)mcu(?:-|$)|(?:core|kern)(?:e|en)?(?:-|$)|(?:^|-)[a-z]*?(?<!kon)takt(?:e|es|en|frequenz\w*|rate\w*|ung)?(?:-|$)/
/** Funkmodul samt Antenne oder Empfänger („WLAN-Antenne", „GPS-Empfänger") – keine HF-Messaufgabe. */
const F_MODULE = /w-?lan|wi-?fi|bluetooth|lora|zigbee|mobilfunk|nb-?iot|gps|gnss|(?:^|-)(?:ble|lte|gsm|nfc)(?:-|$)/
type FClass = 'measure' | 'other' | undefined
/** Was ein Wort über eine Frequenz daneben sagt: Messaufgabe, etwas anderes (Funk, PWM, Takt, Zeitbasis) oder nichts. */
function fclass(w: string): FClass {
  if (F_TIMEBASE.test(w)) return 'other'
  if (F_STRONG.test(w)) return 'measure'
  if (F_RADIO.test(w) || F_PWM.test(w) || F_CLOCK.test(w)) return 'other'
  if (F_WEAK.test(w)) return 'measure'
  return undefined
}
/**
 * Wie ausdrücklich ein Wort fürs Messen eine Frequenz misst: 'freq' ausdrücklich (Frequenzzähler, Frequenzmessung, HF-Zähler,
 * Abgleich, „Frequenz … messen", „Messung der Frequenz von …"), 'count' ein Zähler als Gerät (Zähler, Impulszähler) oder ein
 * „Signal" zwischen Wort und Gegenstand, 'any' Messen oder Zählen allgemein (Messung, Erfassung, zählen).
 */
type FHead = 'freq' | 'count' | 'any'
const F_RANK: Record<FHead, number> = { any: 0, count: 1, freq: 2 }
/** obj: Funk- oder Zeitbasis-Wort, das gemessen wird („Frequenzzähler für Amateurfunk") – zählt dann fürs Messen; by: welches Wort fürs Messen. */
interface FWord { i: number; j: number; w: string; c: FClass; obj?: boolean; by?: FHead }
// Funk oder Zeitbasis als Gegenstand der Messung: ein Wort fürs Messen davor, über eine Präposition angeschlossen
// („Frequenzzähler für Amateurfunk", „zum Abgleich von Funkgeräten", „für Quarzoszillatoren", „für 433-MHz-Funksignale").
// Das eigene Funkmodul des Geräts bleibt Funk („ESP32 mit 433-MHz-Funkmodul", „Frequenzzähler mit WLAN", „433-MHz-Sender
// mit ESP32", „32,768-kHz-Quarz für die RTC").
const F_OBJ_PREP = /^(?:für|von|vom|des|der|zum|zur|im|am|auf|for|of)$/
/** Hier endet der Weg zum Wort fürs Messen: was danach kommt, hat das Gerät („mit WLAN", „per Funk"). */
const F_OBJ_STOP = /^(?:mit|ohne|per|via|über|durch|samt|plus|inkl\w*|with|without|over|using)$/
/** Funkmodul als Ausstattung und der bloße Name eines Funkstandards – nie Messgegenstand („Funkmodul", „WLAN-Antenne",
 *  „LoRa-Transceiver", „Frequenzzähler für LoRa"). */
const F_OWN_RADIO = /modul|module|chip|transceiver|antenn|^(?:w-?lan|wi-?fi|bluetooth|ble|lora|lorawan|zigbee|lte|gsm|nb-?iot|mobilfunk)$/
/** Funkstandard im Kompositum („WLAN-Clients", „Bluetooth-Geräte", „BLE-Beacons", „LoRa-Sender"). */
const F_STANDARD = /w-?lan|wi-?fi|bluetooth|lora|zigbee|mobilfunk|nb-?iot|(?:^|-)(?:ble|lte|gsm)(?:-|$)/
/** Funk als Verbindung oder Funkgerät im Einsatz („Funk-Gateway", „Funknetz", „Funksteckdose", „Funksensor", „Funkuhr"): Weg der Daten. */
const F_LINK = /gateway|netz|übertrag|empfänger|steckdose|sensor|thermometer|fernbedien|kontakt|taster|schalter|klingel|melder|modem|router|repeater|bridge|brücke|verbindung|anbindung|strecke|link|schnittstelle|daten|telegramm|protokoll|wetterstation|uhr(?:en)?$/
/**
 * Funkstandard oder Funkverbindung im Kompositum misst nur ein Wort, das ausdrücklich eine Frequenz misst („Frequenzzähler für
 * LoRa-Sender", „zum Abgleich von Funkempfängern") – „Zähler für Bluetooth-Beacons", „Personenzähler für WLAN-Clients",
 * „Impulse zählen vom Funksensor" zählen Geräte oder Daten. Nennt das Wort ein Signal oder eine Frequenz („WLAN-Signale"),
 * ist es ein Funksignal wie jedes andere.
 */
const linkRadio = (w: string) => F_RADIO.test(w) && (F_STANDARD.test(w) || F_LINK.test(w)) && !/signal|frequen/.test(w)
/** Andere Messgröße als eine Frequenz: „Temperatur messen für Funkthermometer" misst nicht den Funk. */
const F_NON_FREQ = /temperatur|spannung|strom|druck|feuchte|gewicht|füllstand|abstand|distanz|helligkeit|licht|co2/
/** Daten, die übertragen werden („Messwerte", „Messdaten", „Zählerstand", „Stromverbrauch") – kein Messen einer Frequenz. */
const F_DATA = /messwert|messdat|zählerst|verbrauch/
/** Wort fürs Messen einer Frequenz ohne „Frequenz" im Wort: Zähler als Gerät (nicht Zählerstand), HF-/Impulszähler, Abgleich. */
const F_FREQ_HEAD = /^(?:(?:hf|rf|impuls|puls|takt)-?)?zähler[ns]?$|^(?:frequency-)?counters?$|abgleich/
/** … davon ausdrücklich eine Frequenz: Frequenz im Wort, Abgleich, HF-/RF-Zähler. */
const F_FREQ_EXPLICIT = /frequen|abgleich|^(?:hf|rf)-?(?:zähler|counter)/
/** Messen oder Zählen als Tätigkeit, ohne eigenen Gegenstand im Wort („messen", „Messung", „Erfassung", „zählen") – nicht „Personenzähler". */
const F_ACT = /^(?:(?:mess|zähl|erfass)(?:en|ung(?:en)?)|count(?:ing)?|measur(?:e|es|ing|ements?))$/
/** Messgegenstand, der eine Frequenz ist (für die Zahl hinter dem Controller: „Frequenzzähler mit ESP32, 50 MHz"). */
const F_FREQ_TASK = /frequen|zähl|count|signal|puls|drehzahl|tacho|messbereich|bereich|range|eingang|input|(?:^|-)(?:hf|rf)(?:-|$)/
/**
 * Messaufgabe, der auch eine Zahl weiter weg gehören kann (Zahl allein im Aufzählungsglied): ausdrücklich Frequenz, Zähler,
 * Drehzahl, Messbereich, HF oder ein Eingang für Signale, Impulse oder Takt – nicht „Eingang für Taster", „Signal-LED",
 * „Signal für Servo": Eingang, Signal, Bereich oder Puls allein sagen nichts über eine Frequenz.
 */
const F_FREE_TASK = /frequen|zähl|count|drehzahl|tacho|messbereich|(?:^|-)(?:hf|rf)(?:-|$)|(?:signal|puls|takt|clock)-?(?:eingang|input)/
/** Artikel – zwischen Wort fürs Messen und Gegenstand keine Messgröße („Messung der Frequenz eines Quarzoszillators"). */
const F_ARTICLE = /^(?:der|die|das|den|dem|des|ein|eine|eines|einer|einem|einen|the|a|an)$/
/** Wort fürs Messen mit einer anderen Messgröße vorn im Kompositum („Reichweitenmessung", „Leistungsmessung") – nicht
 *  „Messung", „Messgerät", „Taktmessung", „HF-Messung", „Signaleingang". */
/** Größen, die selbst die Frequenz sind oder an ihr hängen („Messung des Takts / der Periodendauer / der Toleranz von Quarzen") */
const F_FREQ_QTY = /takt|puls|impuls|period|schwing|resonanz|abweich|toleranz|genauigkeit|drift|clock|pulse|tolerance/
/** Tätigkeiten neben dem Messen („Messgerät zum Testen von Quarzen", „Messung und Anzeige von …") – keine Messgröße */
const F_ACTIVITY = /test|prüf|kontroll|anzeig|kalibrier|abgleich|überwach|überprüf|check|display/
/** Verbindung zweier Tätigkeiten: was dahinter stand, war keine Messgröße („Messung und Kalibrierung von Funkgeräten") */
const F_JOIN = /^(?:und|oder|bzw|sowie|zum|zur|and|or)$/
const F_HEAD_QTY =(w: string) => { const p = /^(.*?)(?:mess|zähl|erfass|measur|count|eingang|input)/.exec(w)?.[1] ?? ''; return !!p && !/^(?:hf|rf|vhf|uhf|takt|signal|puls|impuls|frequenz\w*)-?$/.test(p) }
function markObjects(t: string, ws: FWord[]): FWord[] {
  // Zwei Wörter hängen zusammen: nur Leerzeichen, Bindestrich, Schrägstrich oder ein Dezimalzeichen („2,4-GHz-Signale")
  // dazwischen – kein Komma, Doppelpunkt, Klammer oder Satzende
  const joined = (x: FWord, y: FWord) => { const g = t.slice(x.j, y.i); return /^[\s/–-]*$/.test(g) || (/^[.,]$/.test(g) && /\d$/.test(x.w) && /^\d/.test(y.w)) }
  // … oder stehen wenigstens im selben Satzteil
  const clause = (x: FWord, y: FWord) => joined(x, y) || !/[,;:!?()]|\./.test(t.slice(x.j, y.i))
  const strong = (k: number) => {
    const w = ws[k], p = ws[k - 1]
    return w.c === 'measure' && F_STRONG.test(w.w) && !F_NON_FREQ.test(w.w) && !F_DATA.test(w.w) && !(p && joined(p, w) && F_NON_FREQ.test(p.w))
  }
  // Wort fürs Messen und wie ausdrücklich es eine Frequenz misst (FHead) – auch „Frequenz/Signal", wenn ein Wort fürs Messen
  // am Ende des Satzteils steht („Frequenz von Funkgeräten messen")
  const headOf = (k: number): FHead | undefined => {
    const w = ws[k], fq = F_FREQ_EXPLICIT.test(w.w)
    if (F_FREQ_HEAD.test(w.w) && !F_NON_FREQ.test(w.w)) return fq ? 'freq' : 'count'
    if (strong(k)) return fq ? 'freq' : 'any'
    if (w.c !== 'measure' || !/frequen|signal/.test(w.w)) return undefined
    for (let n = k + 1; n < ws.length && clause(ws[n - 1], ws[n]); n++) if (strong(n)) return /frequen/.test(w.w) ? 'freq' : 'count'
    return undefined
  }
  // Steht im selben Satzteil davor ein Gerät oder eine Aufgabe, die ausdrücklich eine Frequenz misst (Frequenzzähler,
  // Frequenzmessung, HF-Zähler: „Frequenzzähler mit Vorteiler zum Messen …")?
  const freqBefore = (k: number) => {
    for (let n = k - 1; n >= 0 && clause(ws[n], ws[n + 1]); n--) {
      if (F_NON_FREQ.test(ws[n].w) || F_DATA.test(ws[n].w)) return false
      if ((strong(n) || F_FREQ_HEAD.test(ws[n].w)) && F_FREQ_EXPLICIT.test(ws[n].w)) return true
    }
    return false
  }
  // Funk oder Zeitbasis wird gemessen, wenn davor (über eine Präposition) ein Wort fürs Messen steht, das dazu passt: Ein
  // Funksignal („Funksignale", „WLAN-Signale") misst jedes („Messung von Funksignalen"); Funkgeräte, Bänder, Funkdienste und
  // Quarze ein Zähler oder ein Wort fürs Messen einer Frequenz („Zähler für Amateurfunk", „Messung der Frequenz von Quarzen");
  // Funkstandard und Funkverbindung im Kompositum nur ein Wort, das ausdrücklich eine Frequenz misst (linkRadio).
  // „Messung des Stromverbrauchs von Funksteckdosen", „Messwerte zum Funkempfänger" messen keinen Funk.
  // Ein Quarz oder Oszillator hat nur seine Frequenz zu messen: Ihn misst jedes Wort fürs Messen („Messung von
  // Quarzoszillatoren, 25 MHz", „Messgerät für Quarze"). Ein Funkgerät misst jedes Wort fürs Messen, wenn im eigenen
  // Aufzählungsglied ein Band dieses Geräts steht („Messung von Funkgeräten 144 MHz") – die Bandangabe zeigt die Frequenzaufgabe.
  const seps = [...t.matchAll(F_ITEM)].map(m => m.index ?? 0)
  const ownBand = (w: FWord) => {
    const lo = Math.max(0, ...seps.filter(s => s < w.i).map(s => s + 1)), hi = Math.min(t.length, ...seps.filter(s => s >= w.j))
    // … oder im Glied direkt danach, wenn dort nur die Zahl steht („Messung von Funkgeräten, 144 MHz" – nicht „…, ESP32, 240 MHz")
    const nx = Math.min(t.length, ...seps.filter(s => s > hi))
    const end = hi < t.length && /^\s*\d+(?:[.,]\d+)?\s*-?\s*(?:ghz|mhz|khz|hz)\s*$/.test(t.slice(hi + 1, nx)) ? nx : hi
    return [...t.slice(lo, end).matchAll(F_NUM)].some(m => usual(w.w, +m[1].replace(',', '.') * F_UNIT[m[2]]))
  }
  ws.forEach((w, k) => {
    if (w.c !== 'other' || !(F_RADIO.test(w.w) || F_TIMEBASE.test(w.w)) || F_PWM.test(w.w) || F_CLOCK.test(w.w) || F_OWN_RADIO.test(w.w)) return
    const need: FHead = /signal|frequen/.test(w.w) || (F_OSC.test(w.w) && !F_NON_FREQ.test(w.w)) ? 'any' : linkRadio(w.w) ? 'freq'
      : F_RADIO.test(w.w) && !F_TIMEBASE.test(w.w) && ownBand(w) ? 'any' : 'count'
    const fits = (h: FHead | undefined): h is FHead => !!h && F_RANK[h] >= F_RANK[need]
    const mark = (h: FHead) => { w.obj = true; w.c = 'measure'; w.by = h }
    // Quarz oder Funkgerät mit eigenem Band nach einem allgemeinen Wort fürs Messen ('any'): Gemessen ist nur dann die Frequenz,
    // wenn keine andere Messgröße genannt ist – weder zwischen Wort und Präposition („Messung der Sendeleistung von
    // Funkgeräten", „Messung des ESR von Quarzen") noch vorn im Wort selbst („Reichweitenmessung von Funksendern").
    const lowered = need === 'any' && !/signal|frequen/.test(w.w)
    // passed: „Frequenz" oder „Signal" zwischen dem Wort fürs Messen und dem Gegenstand („Messung der Frequenz von Funkgeräten");
    // quantity: ein anderes Wort zwischen Wort fürs Messen und Präposition – die eigentliche Messgröße
    let prep = false, passed: FHead | undefined, quantity = false
    for (let n = 1, a = w; n <= 6; n++) {
      const b = ws[k - n]
      if (!b || !joined(b, a) || F_OBJ_STOP.test(b.w)) return
      // eine andere Messgröße oder Daten dazwischen („Messung des Stromverbrauchs von Funksteckdosen"): Funk ist nicht gemessen
      if (F_NON_FREQ.test(b.w) || F_DATA.test(b.w)) return
      // Aufzählung hinter einem Messgegenstand („für Quarze und Funkgeräte"): dasselbe Wort fürs Messen
      if (b.obj) { if (need !== 'freq' || b.by === 'freq') mark(b.by ?? 'count'); return }
      let h = headOf(k - n)
      if (h && passed && F_RANK[passed] > F_RANK[h]) h = passed
      // Messen allgemein hinter einem Frequenzzähler im selben Satzteil misst eine Frequenz („Frequenzzähler mit Vorteiler zum
      // Messen von LoRa-Sendern") – über „mit" hinweg, denn der Gegenstand hängt schon am Wort fürs Messen
      if (h === 'any' && F_ACT.test(b.w) && freqBefore(k - n)) h = 'freq'
      if (fits(h)) { if (prep && !(lowered && h === 'any' && (quantity || F_HEAD_QTY(b.w)))) mark(h); return }
      // Funkstandard und Funkverbindung gehören zum nächsten Wort fürs Messen – misst das keine Frequenz („Frequenzzähler und
      // Personenzähler für WLAN-Clients", „Zähler zum Messen von LoRa-Sendern"), sind sie kein Messgegenstand
      if (h && need === 'freq') return
      if (b.c === 'measure' && /frequen|signal/.test(b.w)) {
        const p: FHead = /frequen/.test(b.w) ? 'freq' : 'count'
        if (!passed || F_RANK[p] > F_RANK[passed]) passed = p
      } else if (F_JOIN.test(b.w)) quantity = false
      else if (prep && !F_OBJ_PREP.test(b.w) && !F_ARTICLE.test(b.w) && !F_FREQ_QTY.test(b.w) && !F_ACTIVITY.test(b.w)) quantity = true
      if (F_OBJ_PREP.test(b.w)) prep = true
      else if (b.c === 'other') return
      a = b
    }
  })
  return ws
}
const fwords = (t: string): FWord[] => { const u = t.replace(/\bup to\b/g, 'up-to'); return markObjects(u, [...u.matchAll(F_WORD)].map(m => ({ i: m.index ?? 0, j: (m.index ?? 0) + m[0].length, w: m[0], c: fclass(m[0]) }))) }
/** Satzgrenzen (kein Dezimalpunkt): Umfeld einer Zahl nur im selben Satz. */
const F_STOP = /[;!?\n]|\.(?!\d)/g
// Prozessortakt direkt hinter dem Controller: „ESP32 mit 240 MHz", „ESP32 @ 240 MHz", „ESP32 (240 MHz)"
const F_MCU = /(?:esp32[\w-]*|\w*controller)(?:\s+(?:board|modul\w*|module|chip|soc))?\s*(?:mit|@|at|bei|auf|läuft mit|läuft auf|runs at|running at|clocked at|getaktet mit|\()?\s*$/
// … oder nur durch Komma getrennt („ESP32-S3, 240 MHz") – Messbereich nur mit einem Wort fürs Messen im eigenen Glied oder im
// Glied des Controllers („Frequenzzähler mit ESP32, 50 MHz")
const F_MCU_LIST = /(?:esp32[\w-]*|\w*controller)\s*[,:]\s*$/
const F_NUM = /(\d+(?:[.,]\d+)?)\s*-?\s*(ghz|mhz|khz|hz)\b/g
/** Trenner zwischen Aufzählungsgliedern: Semikolon und Komma – nicht das Dezimalkomma („2,4 GHz"); Doppelpunkt und Klammer bleiben im Glied. */
const F_ITEM = /;|(?<!\d),|,(?!\d)/g
/** Typische Funkbänder in MHz je Funkstandard – WLAN 2,4/5/6 GHz, Bluetooth 2,4 GHz, LoRa 433/868/915 MHz, Mobilfunk … */
const F_STD_BANDS: [RegExp, [number, number][]][] = [
  [/w-?lan|wi-?fi/, [[2400, 2500], [4900, 7200]]],
  [/bluetooth|(?:^|-)ble(?:-|$)/, [[2400, 2500]]],
  [/zigbee/, [[868, 870], [902, 928], [2400, 2500]]],
  [/lora/, [[430, 440], [862, 876], [902, 928], [2400, 2500]]],
  [/mobilfunk|nb-?iot|(?:^|-)(?:lte|gsm)(?:-|$)/, [[700, 960], [1700, 2200], [2500, 2700], [3400, 3800]]]
]
/** … und für Funk allgemein: 13,56 und 27 MHz (ISM, CB), 40,68, VHF (2-m-Band, Seefunk), 315, UHF (433, PMR446), 868/915, Mobilfunk, 2,4/5/6 GHz. */
const F_BANDS: [number, number][] = [[13.5, 13.6], [26.9, 27.5], [40.6, 40.7], [136, 174], [314, 316], [400, 470], [700, 960], [1700, 2200], [2400, 2700], [3400, 3800], [4900, 7200]]
/** Typische Prozessortakte in MHz: ESP32 (80/160/240, H2 96, C2 120, P4 360/400) und gängige Mikrocontroller. */
const F_ESP_CLOCKS = [80, 96, 120, 160, 240, 360, 400]
const F_MCU_CLOCKS = [8, 12, 16, 20, 24, 32, 48, 64, 72, 80, 84, 96, 120, 133, 150, 160, 168, 170, 180, 200, 216, 240, 400, 480, 550, 600]
/**
 * Passt die Zahl zu dem Wort für Funk, PWM, Takt oder Zeitbasis daneben – ein Funkband, eine PWM-Frequenz, ein Prozessortakt?
 * („Frequenzzähler, WLAN, 2,4 GHz" ja, „Frequenzzähler, WLAN, 50 MHz" nein). Zeitbasis („TCXO, 10 MHz") immer.
 */
function usual(w: string, mhz: number): boolean {
  if (F_TIMEBASE.test(w)) return true
  if (F_PWM.test(w)) return mhz <= 1
  if (F_RADIO.test(w)) return (F_STD_BANDS.find(([re]) => re.test(w))?.[1] ?? F_BANDS).some(([lo, hi]) => mhz >= lo && mhz <= hi)
  return F_MCU_CLOCKS.some(c => Math.abs(c - mhz) < 0.01)
}
/**
 * Frequenzangaben samt Umfeld. Zuerst zählt das eigene Aufzählungsglied der Zahl: Das nächste eingeordnete Wort davor oder
 * danach entscheidet (bei Gleichstand das fürs Messen) – steht dort Funk, PWM, Takt oder Zeitbasis, zählt die Zahl nicht.
 * Ein Kompositum mit der Zahl selbst („433-MHz-Funkmodul", „50-MHz-Zähler") liegt am nächsten. Steht im eigenen Glied
 * nichts, entscheidet das Glied davor (die Zahl ergänzt meist das Vorige: „Frequenzzähler für Amateurfunk, 150 MHz"), erst
 * dann das danach – ein Wort jenseits eines Kommas gewinnt keinen Gleichstand.
 * Steht die Zahl allein in ihrem Glied („Frequenzzähler, ESP32, 50 MHz", „Frequenzzähler, WLAN, 50 MHz") und nennt der Satz
 * eine Messaufgabe ohne eigene Frequenz, gehört die Zahl zur Aufgabe – Takt oder Funkband ist sie dann nur, wenn sie dazu
 * passt (ESP32 240 MHz, WLAN 2,4 GHz). Hat die Aufgabe schon ihre Zahl („ESP32-S3, 240 MHz, Frequenzzähler bis 5 MHz") oder
 * fehlt sie, entscheiden Controller und Nachbarglied wie oben.
 */
function freqMentions(t: string): FreqMention[] {
  const out: FreqMention[] = [], words = fwords(t)
  const stops = [...t.matchAll(F_STOP)].map(m => m.index ?? 0)
  const seps = [...t.matchAll(F_ITEM)].map(m => m.index ?? 0)
  /** Aufzählungsglied um die Stelle p: [Anfang, Ende) */
  const item = (p: number): [number, number] => [Math.max(0, ...seps.filter(s => s < p).map(s => s + 1)), Math.min(t.length, ...seps.filter(s => s >= p))]
  const nums = [...t.matchAll(F_NUM)].map(m => ({ i: m.index ?? 0, j: (m.index ?? 0) + m[0].length }))
  const inside = (w: { i: number; j: number }, [lo, hi]: [number, number]) => w.i >= lo && w.j <= hi
  const task = (w: FWord) => w.c === 'measure' && (w.obj || F_FREQ_TASK.test(w.w))
  for (const m of t.matchAll(F_NUM)) {
    const i = m.index ?? 0, j = i + m[0].length, mhz = +m[1].replace(',', '.') * F_UNIT[m[2]]
    const from = Math.max(0, i - 50, ...stops.filter(s => s < i).map(s => s + 1)), to = Math.min(j + 30, ...stops.filter(s => s >= j))
    const dist = (w: FWord) => w.j <= i ? (w.i >= from ? i - w.j : Infinity) : w.i >= j ? (w.j <= to ? w.i - j : Infinity) : 0
    const nearest = ([lo, hi]: [number, number]): { d: number; c: FClass; w: string } | undefined => {
      let b: { d: number; c: FClass; w: string } | undefined
      for (const w of words) {
        const d = dist(w)
        if (!w.c || d === Infinity || w.i < lo || w.j > hi) continue
        if (!b || d < b.d || (d === b.d && w.c === 'measure')) b = { d, c: w.c, w: w.w }
      }
      return b
    }
    const own = item(i), left: [number, number] | undefined = own[0] > 0 ? item(own[0] - 1) : undefined
    const right: [number, number] | undefined = own[1] < t.length ? item(own[1] + 1) : undefined
    const mine = nearest(own)
    const best = mine ?? (left && nearest(left)) ?? (right && nearest(right))
    // Zahl allein im Glied, und im selben Satz steht eine Messaufgabe ohne eigene Frequenz (nicht „Messwerte", „Zählerstand",
    // „Spannungseingang", „Eingang für Taster")
    const sentence: [number, number] = [Math.max(0, ...stops.filter(s => s < i).map(s => s + 1)), Math.min(t.length, ...stops.filter(s => s >= j))]
    const free = !mine && words.some(w => w.c === 'measure' && (w.obj || F_FREE_TASK.test(w.w)) && inside(w, sentence) && !F_NON_FREQ.test(w.w) && !F_DATA.test(w.w) && !nums.some(n => inside(n, item(w.i))))
    const next = words.find(w => w.i >= j)
    if (best?.c === 'other' && !(free && !usual(best.w, mhz))) continue
    const before = t.slice(from, i)
    // Takt direkt am Controller – außer die Zahl gehört zu einem Wort fürs Messen („ESP32 mit 50 MHz Zähleingang",
    // „ESP32 mit 50-MHz-Zähler")
    const adjacent = best?.c === 'measure' && (best.d === 0 || (next?.c === 'measure' && /^\s*$/.test(t.slice(j, next.i))))
    if (F_MCU.test(before) && !adjacent) continue
    if (F_MCU_LIST.test(before)) {
      // Glied des Controllers: bei „ESP32, 240 MHz" das davor, bei „ESP32: 240 MHz" das eigene. Hat es schon eine eigene
      // Frequenz („Frequenzzähler bis 5 MHz mit ESP32, 240 MHz"), ist die Zahl dahinter der Takt.
      const mcu = /,\s*$/.test(before) && left ? left : own
      const ownTask = words.some(w => task(w) && inside(w, own))
      const mcuTask = mcu !== own && words.some(w => task(w) && inside(w, mcu)) && !nums.some(n => inside(n, mcu))
      // Zahl allein hinter „ESP32," und eine Aufgabe ohne Frequenz anderswo im Satz („Frequenzzähler, ESP32, 50 MHz"): Takt
      // nur, wenn die Zahl ein Takt des Controllers ist
      const clock = (/esp32[\w-]*\s*[,:]\s*$/.test(before) ? F_ESP_CLOCKS : F_MCU_CLOCKS).some(c => Math.abs(c - mhz) < 0.01)
      if (!ownTask && !mcuTask && !(free && !clock)) continue
    }
    out.push({ mhz, measure: best?.c === 'measure' || free })
  }
  return out
}
/** Funk als Gegenstand der Messung („Frequenzzähler für Amateurfunk", „zum Abgleich von Funkgeräten") – eine HF-Aufgabe. */
const radioObject = (t: string) => fwords(t).some(w => w.obj && F_RADIO.test(w.w))
/**
 * Text für die Stichwörter ohne Wörter, die nur nach Messen klingen: mode 'measure' nimmt Funk, PWM, Takt und Zeitbasis
 * mit einem Wortteil fürs Messen heraus („WLAN-Signal", „Taktfrequenz", „PWM-Pulse") – außer ein Wort fürs Messen steht
 * direkt daneben („Taktfrequenz messen"); 'generate' nur Funk und PWM („PWM-Signal erzeugen" ist kein Generator);
 * 'rf' Funkmodule mit Antenne oder Empfänger („WLAN-Antenne"). Gleich lang wie t, damit Positionen stimmen.
 */
function neutral(t: string, mode: 'measure' | 'generate' | 'rf'): string {
  const words = fwords(t)
  let out = t
  words.forEach((w, k) => {
    let drop = false
    if (mode === 'rf') drop = F_MODULE.test(w.w) && /antenn|empfänger|receiver/.test(w.w)
    else if (mode === 'generate') drop = (F_RADIO.test(w.w) || F_PWM.test(w.w)) && !F_TIMEBASE.test(w.w) && F_WEAK.test(w.w)
    else {
      drop = w.c === 'other' && (F_WEAK.test(w.w) || F_STRONG.test(w.w))
      // Nachbarn bis zwei Wörter weit, nur über Leerzeichen (nicht über Komma oder Satzende)
      for (const dir of [-1, 1]) {
        for (let n = 1, a = w; drop && n <= 2; n++) {
          const b = words[k + dir * n]
          if (!b || !/^\s+$/.test(dir < 0 ? t.slice(b.j, a.i) : t.slice(a.j, b.i))) break
          if (b.c === 'measure' && F_STRONG.test(b.w)) drop = false
          a = b
        }
      }
    }
    if (drop) out = out.slice(0, w.i) + ' '.repeat(w.j - w.i) + out.slice(w.j)
  })
  return out
}

// Bedienung aus der Ferne: Gerät oder Weg (App, Handy, PC, WLAN, Netzwerk …), davor Präposition, Artikel und ein Beiwort
const UI_MEDIUM = '(?:app|web\\w*|handy|smartphone|browser|pc|rechner|computer|laptop|tablet|telefon|w-?lan|wi-?fi|netzwerk|lan|internet|fernzugriff|bluetooth|cloud|server|mqtt|home ?assistant|alexa|sprach\\w*)s?\\b'
// ein Füllwort, aber keine Aufzählung („mit WLAN und Bedienelementen" bleibt Bedienung vor Ort)
const UI_W = '(?:(?!und\\b|oder\\b|sowie\\b|and\\b|or\\b)\\w+\\s+)'
const UI_VIA = `(?:per|über|via|mit|vom|von|durch|aus)\\s+(?:(?:der|dem|den|das|die|ein\\w*|unser\\w*|mein\\w*|ihr\\w*|sein\\w*)\\s+)?${UI_W}?`
const UI_REMOTE = new RegExp([
  '\\b(?:boot(?:loader)?|reset|rst|en|flash)[- ]?(?:tast|knopf|knöpf|button)\\w*', 'fernbedien\\w*', 'knopfzell\\w*',
  '(?:app|web|handy|smartphone|browser|w-?lan|wi-?fi|remote|online|pc|tablet)[- ]?bedien\\w*',
  `bedien\\w*\\s+${UI_W}?${UI_VIA}${UI_MEDIUM}`, `${UI_VIA}${UI_MEDIUM}\\s+${UI_W}{0,2}bedien\\w*`
].join('|'), 'g')

/** Quelle, die gemessen wird („ein Hallsensor erzeugt ein Signal", „der Geber erzeugt …", „der Wasserzähler erzeugt Impulse"). */
const G_SOURCE = /sensor|geber|encoder|quelle|schranke|oszillator|quarz|spule|pickup|tonabnehmer|mikrofon|antenne|prüfling|\bdut\b|motor|lüfter|(?:wasser|gas|strom|wärme|energie)-?zähler/
/** „auch, zusätzlich, außerdem …": das Gerät erzeugt neben dem Messen noch etwas. */
const G_ALSO = /^(?:auch|zusätzlich|außerdem|ebenfalls|gleichzeitig|nebenbei|daneben)$/
/** Das Gerät selbst als Subjekt („der ESP32 erzeugt …", „die Platine erzeugt …"). */
const G_DEVICE = /esp32|controller|\bmcu\b|platine|\bboard\b/
/** Trenner der Teilsätze – nicht das Dezimalkomma („1,5 MHz") und nicht der Dezimalpunkt. */
const G_SEP = /[;:!?()\n]|(?<!\d),|,(?!\d)|\.(?!\d)/g
/** Präposition vor einem Gegenstand, an dem oder für den gemessen wird („für eine Schaltung", „am Lüfter", „vom Motor"). */
const G_PREP = /^(?:für|fürs|von|vom|an|am|ans|zum|zur|bei|beim|in|im|ins|auf|aus|unter|hinter|neben)$/
/** … und vor der Ausstattung des Geräts („mit ESP32", „per WLAN") – dahinter steht weiter das Gerät. */
const G_WITH = /^(?:mit|ohne|per|via|über|samt|plus|inkl\w*)$/
/** Zahl oder Einheit („50 MHz", „12 V") – nichts, was ein Signal erzeugt. */
const G_UNIT = /^[\d.,–-]+$|^(?:[kmg]?hz|[mkµu]?[vaw]|mah|ppm|db|°c|mm|cm)$/
/**
 * Endet der Satzteil mit dem, woran gemessen wird – einem Gegenstand hinter einer Präposition („Frequenzzähler für eine
 * Schaltung", „Drehzahlmessung am Lüfter") oder einer Quelle („…, Hallsensor")? Dann erzeugt der das Signal, nicht das Gerät.
 * Zahl und Einheit am Ende („Frequenzzähler für 50 MHz") sind kein solcher Gegenstand.
 */
function endsInObject(ws: string[]): boolean {
  const last = ws[ws.length - 1] ?? ''
  if (!last || G_UNIT.test(last)) return false
  if (G_SOURCE.test(last)) return true
  for (let n = ws.length - 2; n >= 0; n--) { if (G_PREP.test(ws[n])) return true; if (G_WITH.test(ws[n])) return false }
  return false
}
/**
 * „erzeugt/generiert" (ohne „werden"), wo das Gerät selbst erzeugt, als Infinitiv („erzeugen") – für die Erkennung eines
 * Generators neben Zählen/Messen: ein Relativsatz zum Gerät mit dem Verb am Ende („Frequenzzähler, der zusätzlich ein
 * Testsignal erzeugt", „Messgerät, das Sinus und Rechteck erzeugt und …"), ein Teilsatz mit „auch/zusätzlich/außerdem" oder
 * ohne eigenes Subjekt („Frequenzzähler, erzeugt außerdem einen Takt") oder mit dem Gerät als Subjekt („der ESP32 erzeugt …").
 * Ist eine Quelle das Subjekt („ein Hallsensor erzeugt ein Signal", „Sensor, der eine Frequenz erzeugt") oder das, woran
 * gemessen wird („Frequenzzähler für eine Schaltung, die einen Takt erzeugt", „Drehzahlmessung am Lüfter, erzeugt ein
 * Tachosignal"), bleibt es stehen.
 */
function deviceMakes(t: string): string {
  const seps = [...t.matchAll(G_SEP)].map(m => m.index ?? 0)
  const wordsOf = (x: string) => x.trim().split(/\s+/).filter(Boolean)
  // Satzteil vor dem Trenner an der Stelle e – Teilsätze nur aus Zahl und Einheit („12 V") übersprungen
  const before = (e: number): string[] => {
    for (let end = e; end >= 0;) {
      const s = Math.max(-1, ...seps.filter(x => x < end)), ws = wordsOf(t.slice(s + 1, end))
      if (!ws.every(w => G_UNIT.test(w))) return ws
      end = s
    }
    return []
  }
  return t.replace(/\b(erzeug|generier)t\b(?!\s+werden)/g, (m: string, stem: string, at: number) => {
    const cs = Math.max(-1, ...seps.filter(s => s < at)), ce = Math.min(t.length, ...seps.filter(s => s > at))
    const pre = wordsOf(t.slice(cs + 1, at)), post = wordsOf(t.slice(at + m.length, ce))
    if (pre.some(w => G_SOURCE.test(w))) return m
    // Relativsatz: „…, der/die/das/welcher … erzeugt" – Verb am Ende (oder vor „und …"); Bezugswort ist das Wort vor dem Komma:
    // das Gerät, nicht das, woran gemessen wird („Frequenzzähler für ein Gerät, das ein Rechtecksignal erzeugt")
    if (t[cs] === ',' && /^(?:der|die|das|welche[rsm]?)$/.test(pre[0] ?? '') && (!post.length || /^(?:und|oder|sowie)$/.test(post[0]))) {
      return endsInObject(before(cs)) ? m : stem + 'en'
    }
    // Hauptsatz: Quelle als Subjekt hinter dem Verb („erzeugt der Geber …", „erzeugt ein Hallsensor …")
    const after = post.filter(w => !G_ALSO.test(w))
    if (G_SOURCE.test(after[0] ?? '') || (/^(?:der|die|das|ein|eine|einen|einem|einer)$/.test(after[0] ?? '') && G_SOURCE.test(after[1] ?? ''))) return m
    if (pre.some(w => G_ALSO.test(w)) || G_ALSO.test(post[0] ?? '') || pre.some(w => G_DEVICE.test(w))) return stem + 'en'
    // ohne eigenes Subjekt das Gerät – außer der Satzteil davor endet mit dem, woran gemessen wird („am Lüfter")
    const subject = pre.filter(w => !G_ALSO.test(w) && !/^(?:und|sowie|dann)$/.test(w))
    return !subject.length && !endsInObject(before(cs)) ? stem + 'en' : m
  })
}
/**
 * Verneinte Signalerzeugung ist kein Wunsch („kein Signal erzeugen", „erzeugt keine Frequenz", „der selbst kein Signal
 * erzeugt", „ohne Signalgenerator") – „nicht nur" schon. Ausgeblendet, gleich lang wie t.
 */
const G_NEG = /\b(?:kein(?:e[nmrs]?)?|nicht(?!\s+nur\b)|ohne)\s+(?:(?!(?:und|oder|sowie|aber|sondern)\s)[\wäöüß-]+\s+){0,2}?[\wäöüß-]*?(?:signal|frequenz|takt|clock|sinus|rechteck|dreieck|sägezahn|rausch|generat)[\wäöüß-]*/g
const unwanted = (t: string) => t.replace(G_NEG, m => ' '.repeat(m.length))

/** Merkmale des Auftrags, an denen die Regeln hängen (aus Text und Anforderungen). Ganze Wörter statt Wortteile:
 *  „Kontakt" ist kein Takt, „Bootloader" kein Boot, „Mobile App" kein Akku, „Protokoll" keine Uhr. */
export function topics(req: Requirements, text = req.summary): Set<string> {
  const t = text.toLowerCase(), s = new Set<string>()
  const has = (re: RegExp, x = t) => re.test(x)
  const fm = freqMentions(t)
  // Stichwörter fürs Messen ohne Funk, PWM, Prozessortakt und Zeitbasis („WLAN-Signal", „Taktfrequenz", „PWM-Pulse")
  const tm = neutral(t, 'measure'), tr = neutral(t, 'rf')
  // Frequenz/Impulse messen; eine Zahl mit Hz nur, wenn sie bei einem Wort fürs Messen steht (nicht WLAN, PWM, CPU-Takt)
  if (has(/frequen|zähler|counter|oszillat|(?:signal|funktions|takt|sinus|rechteck|dreieck|puls|impuls|rausch|ton|wobbel|arbiträr)-?generat|\bgenerator\b|\btakt(?:geber|signal|eingang|messung)\w*|\btakt\w*\s+(?:\w+\s+)?(?:mess|zähl|erfass)|(?:mess|zähl|erfass)\w*\s+(?:\w+\s+)?(?:des\s+|der\s+|den\s+|einen?\s+)?takt|\bclock\s+(?:input|signal|count|frequen|measur)|drehzahl|tacho|\brpm\b|impuls|\bpuls(?:e|en|es|ed)?\b(?!\s*-?\s*(?:weite|breite|width))|pulszähl|signaleingang|signal\w*\s+(?:mess|zähl|auswert|erfass|eingang)/, tm)
    || fm.some(f => f.measure) || req.extras?.includes('signal')) s.add('freq')
  // ausdrücklich ein LNA oder HF-Verstärker genannt (der Parser macht daraus den einfachen Vorverstärker)
  if (has(/\blna\b|low[- ]noise|rauscharm\w*\s+verstärk|(?:\bhf|\brf)[- ]?(?:verstärker|amplifier)/)) s.add('lna')
  if (has(/schwach|klein\w* signal|(?<![a-z])mv\b|millivolt|antenne|antenna|empfind|sensitiv|weak|small signal|vorverst|preamp|\blna\b|low[- ]noise|rauscharm/, tr)) s.add('weak')
  // HF: Antenne, Empfänger, Frequenzen ab 100 MHz (ohne WLAN/Funkmodul), Funk als Messgegenstand („Frequenzzähler für
  // CB-Funk") – 'rf' ohne die bloße Nennung eines LNA
  if (has(/\bhf\b|\brf\b|antenne|antenna|\bsdr\b|\buhf\b|\bvhf\b|(?<!ir-?|infrarot-?)empfänger|receiver|funksignal|funkempf/, tr) || fm.some(f => f.mhz >= 100) || radioObject(t)) s.add('rf')
  if (s.has('rf') || s.has('lna')) s.add('hf')
  // genannte Frequenz über dem, was Vorverstärker und Zähler des ESP32 schaffen (über 10 MHz)
  if (fm.some(f => f.mhz > 10)) s.add('fast')
  if (fm.some(f => f.mhz > 20)) s.add('veryfast')
  if (has(/genau|präzis|ppm|exakt|kalibr|referenz|messgerät|labor|precis|accura/)) s.add('precision')
  // zählen oder messen – dann bleiben die Hinweise fürs Messen, auch wenn zusätzlich etwas ausgegeben wird („Impulsgenerator"
  // zählt nichts)
  if (has(/zähl|counter|\bcount|mess|measur|tacho|drehzahl|impuls|\bpuls/, tm.replace(/(?:impuls|puls)-?generat\w*/g, ' '))) s.add('count')
  // Signale erzeugen: ein Generator ausdrücklich oder „Frequenz/Signal/Takt erzeugen/generieren". Neben Zählen/Messen nur
  // als Wunsch – Infinitiv, Passiv mit „werden" oder Nomen („soll auch eine Frequenz erzeugen", „Testsignal erzeugen kann",
  // „Signalerzeugung"); „ein Hallsensor erzeugt ein Signal" beschreibt die Quelle, die gemessen wird. „ausgeben/Ausgabe" nur
  // ohne Zählen/Messen: „gemessene Frequenz ausgeben" ist Anzeige, kein Generator. PWM- und Funksignale zählen nicht
  // („PWM-Signal erzeugen").
  // Neben Zählen/Messen gilt „erzeugt/generiert" nur, wo das Gerät selbst erzeugt (Relativsatz zum Gerät, „auch/zusätzlich",
  // ohne eigenes Subjekt) – deviceMakes macht daraus den Infinitiv. Verneintes („kein Signal erzeugen") zählt nie.
  const tn = unwanted(t), tv = s.has('count') ? deviceMakes(tn) : tn
  const tg = neutral(tv, 'generate'), sig = '(?:signal|frequenz|(?<!kon)takt|clock)', W = '[\\wäöüß]'
  const make = s.has('count') ? '(?:(?:erzeug|generier)(?:en|ung|bar)\\b|(?:erzeugt|generiert)\\s+werden)' : '(?:erzeug|generier)\\w*'
  // Generator auch im Kompositum („Sinusgenerator", „Pulsgenerator") – nicht „Frequenzgenauigkeit"; Taktausgang
  const genStrong = has(/(?:signal|funktions|frequenz|takt|sinus|rechteck|dreieck|puls|impuls|rausch|ton|wobbel|arbiträr)-?generat|\bgenerator\b|takt-?ausg(?:ang|abe)|signalquelle|\bdds\b|wobbel|sweep|clock\s*(?:gen|out)|si5351|ad9833|signal generator|function generator/, tn)
    || has(new RegExp(`(?:sinus|rechteck|dreieck)${W}*\\s+(?:${W}+\\s+)?${make}|${make}\\s+(?:${W}+\\s+){0,2}(?:sinus|rechteck|dreieck)`), tv)
  // Signal hinter dem Verb auch im Kompositum, aber nur als Prüf-, Mess-, Referenz- oder Kurvensignal („erzeugt ein Testsignal",
  // „erzeugt außerdem einen Takt") – „erzeugt das Schaltsignal", „Lichtsignale", „Startsignale", „einen Kontakt" erzeugen nichts zum Messen
  const sigNoun = `(?:(?:test|mess|prüf|referenz|vergleichs|kalibrier|rechteck|sinus|dreieck|sägezahn|rausch|takt|clock)-?)?${sig}`
  const genVerb = (verb: string) => has(new RegExp(`${sig}(?:${W}*\\s+(?:${W}+\\s+)?)?${verb}|${verb}\\w*\\s+(?:${W}+\\s+){0,2}${sigNoun}`), tg)
  if (genStrong || genVerb(make) || (genVerb('(?:ausgeb|ausgab)') && !s.has('count'))) s.add('generator')
  if (has(/mess|measur|sensor|logger|logging|aufzeich|überwach|monitor|\badc|temperatur|feuchte|drucksensor|druckmess|luftdruck|\bdruck\b|strommess|spannungsmess|leistung\w*\s*mess|leistungsaufnahme|energie/)) s.add('measure')
  // analoge Messwerte (nicht Frequenz): Spannung, Strom, Sensoren am ADC
  if (has(/spannung\w*\s*mess|strom\w*\s*mess|mess\w*\s+(?:von\s+)?(?:spannung|strom|temperatur|druck|gewicht)|\badc|analog|messwert|wägezelle|waage|gewicht|thermoelement|pt100|pt1000|\bntc|\bdms\b/)) s.add('analog')
  if (has(/strom\w*\s*mess|stromverbrauch|leistung\w*\s*mess|leistungsaufnahme|energie|verbrauch(?!er)|\bwatt\b|current sens|power meter|power monitor/) || req.power.source === 'battery') s.add('current')
  // Industrie: ausdrückliche Begriffe – nicht jede „Anlage" (Solaranlage) oder „Maschine" (Kaffeemaschine)
  if (has(/\bsps\b|\bplc\b|hutschiene|din[- ]?rail|industrie|industrial|schaltschrank|maschinensteuer|werkzeugmaschine|\bcnc\b|produktionsanlage|fertigungsanlage|förderanlage|förderband|fördertechnik|schaltanlage|endschalter|limit switch|initiator|näherungs|proximity|(?<![\d.,])24\s*v(?:olt|dc)?\b/) || (req.power.source === 'dc' && req.power.vMax > 20)) s.add('industry')
  // Fahrzeug: „Boot" nur als Wasserfahrzeug – nicht Bootloader, BOOT-Taster, booten, Secure Boot; „Auto" nicht Auto-Reset
  if (has(/\bauto\b(?!\s*-?\s*(?:reset|program|modus|mode|baud))|\bkfz\b|\bpkw\b|\blkw\b|bordnetz|wohnmobil|wohnwagen|camper|(?<!(?:to|secure|fast|cold|warm)\s)\bboot(?:e|es|s)?\b(?!\s*-?\s*(?:loader|tast|knopf|knöpf|button|pin|modus|mode|sel|vorgang|zeit|partition))|boots(?:motor|batterie|elektrik|bordnetz)|motorboot|segelboot|schlauchboot|\bboats?\b|fahrzeug|motorrad|traktor|\bcars?\b|vehicle|automotive/)) s.add('vehicle')
  // Akku: nicht die Pufferbatterie einer Uhr, nicht „Mobile App", „Mobilfunk", „Automobil", „übertragbar"
  if (req.power.source === 'battery' || has(/(?<!puffer|stütz|backup-?|backup\s|rtc-?|rtc\s|coin\s)(?:akku|batterie|battery)|\bmobil(?:e[nrs]?)?\b(?!\s*-?\s*(?:app|telefon|phone|funk|netz|daten|gerät))|\btragbar|portable|handheld|handgerät/)) s.add('battery')
  // Zeit: Zeitstempel, Zeitpläne, Uhr (auch „Echtzeituhr", „RTC") – nicht „Protokoll" (Modbus, MQTT) oder „Zufuhr"
  if (has(/logger|logging|aufzeichn|protokollier|datenprotokoll|messprotokoll|zeitplan|zeitsteuer|schedule|uhrzeit|kalender|timestamp|zeitstempel|\brtc\b|real-?time[- ]?clock|(?<![fr])uhr(?:en)?\b|datalog|data log/)) s.add('time')
  // Bedienung vor Ort: ohne die Taster des Moduls (BOOT/Reset/EN), Fernbedienung, Knopfzelle und Bedienung aus der Ferne
  // („Bedienung über das Handy", „per App bedienbar", „Bedienung per WLAN")
  const ui = t.replace(UI_REMOTE, ' ')
  if (has(/taster|\btasten?\b|bedien|knopf|knöpf|button|menü|vor ort/, ui)) s.add('ui')
  if (has(/sensor|temperatur|feuchte|\bbme|\bsht|\bbmp|luftqual|co2|helligkeit|\blux\b|gyro|beschleunig/)) s.add('sensor')
  // Eingänge: ohne Ausgänge (Lastschalter, Relaiskontakte, potentialfrei), Netzschalter und analoge Eingänge
  const inp = t.replace(/(?:last|leistungs|halbleiter|mosfet|fet|high-?side|low-?side|netz|haupt|ein-?\s*\/?\s*aus|\baus)-?schalt\w*|potentialfrei\w*(?:\s+\w+)?|schaltkontakt\w*|wechselkontakt\w*|relaiskontakt\w*|relais\w*(?:\s+\w+){0,4}?\s+kontakt\w*|analog\w*\s+(?:\w+\s+)?eingäng\w*|analogeingäng\w*/g, ' ')
  if (has(/eingäng|endschalter|schalter|initiator|näherungs|lichtschranke|sps-?ausg|kontakt|digitaleing|\breed\b|limit switch|switch input|digital input|proximity/, inp)) s.add('inputs')
  if (req.features.includes('can') || req.features.includes('rs485') || has(/lange\s+leitung|kabel\w*\s+(?:nach\s+)?außen|meter\s+kabel|feldbus/)) s.add('cable')
  return s
}

// ---------- Kandidaten ----------

interface Cand { id: string; kind: Suggestion['kind']; title: string; group: SuggestGroup; value: string; skip: string; apply?: (r: Requirements) => Requirements; hint?: [number, number, string] }
const withExtra = (e: Extra) => (r: Requirements): Requirements => ({ ...r, extras: [...new Set([...(r.extras ?? []), e])] })

// Zahlen in den Texten aus denselben Bauteilwerten wie die Bausteine (extras.ts), damit Karte und Plan übereinstimmen
const de = (v: number, d = 1) => (Math.round(v * 10 ** d) / 10 ** d).toString().replace('.', ',')
const GAIN = preampGain().loaded, SENS = de(signalSensitivity().stated, 2), SENS_PRE = de(signalSensitivity(GAIN).stated, 2)
/** Größter Eingangsstrom, für den eine PTC im 1812-Gehäuse passt (Haltestrom mit Reserve) – darüber Schmelzsicherung. */
const PTC_UP_TO = de(Math.floor(ptcMax(12) / PTC_MARGIN * 10) / 10)
const SPIKES = 'Spannungsspitzen beim Stecken, Schalten induktiver Lasten oder auf langen Leitungen fängt die TVS ab.'
/** Karte Eingangsschutz: ptc = passt für den Eingangsstrom dieses Entwurfs eine PTC (undefined: noch nicht bekannt). */
function protectCard(ptc?: boolean): { title: string; value: string } {
  if (ptc === false) return { title: 'Eingangsschutz: TVS-Diode, Sicherung im Halter',
    value: `${SPIKES} Eine rückstellende PTC-Sicherung passt nur bis rund ${PTC_UP_TO} A Eingangsstrom – hier fließt mehr, deshalb gehört eine Schmelzsicherung im Halter in die Zuleitung (nicht in den Mehrkosten enthalten).` }
  return { title: 'Eingangsschutz: PTC-Sicherung und TVS-Diode',
    value: `Kurzschluss hinter der Klemme löst die rückstellende Sicherung aus statt Leiterbahnen zu verbrennen${ptc ? '' : ` (PTC bis rund ${PTC_UP_TO} A Eingangsstrom, darüber eine Schmelzsicherung im Halter)`}; ${SPIKES}` }
}

/** Alle Ergänzungen, die zu diesen Anforderungen überhaupt passen (baubar oder als Hinweis). */
function candidates(req: Requirements): Cand[] {
  const mcu = isAvailable(req.mcu), f = new Set(req.features), dc = req.power.source === 'dc'
  const c: Cand[] = []
  // ob eine PTC passt, hängt am Eingangsstrom – build() setzt die Karte nach dem Plan (protectCard)
  if (dc) c.push({ id: 'protect', kind: 'extra', ...protectCard(), group: 'Schutz', apply: withExtra('protect'),
    skip: 'Wenn ein abgesichertes Labornetzteil direkt daneben steht und die Leitungen kurz sind.' })
  if (mcu) c.push({ id: 'vsense', kind: 'extra', title: req.power.source === 'battery' ? 'Akkustand messen (Spannungsteiler am ADC)' : 'Versorgungsspannung messen (Spannungsteiler am ADC)', group: 'Messen', apply: withExtra('vsense'),
    value: (req.power.source === 'battery' ? 'Die Firmware kennt den Ladezustand, kann warnen und rechtzeitig schlafen gehen – bevor die Zelle tiefentladen wird oder der ESP32 im Brownout hängt.' : 'Unterspannung, ein schwaches Netzteil oder Einbrüche beim Schalten erkennen und melden (z. B. in der App) – hilft enorm bei der Fehlersuche im Feld.') + ' ' + vsenseDesign(req).text,
    skip: 'Wenn die Versorgung fest und zuverlässig ist und niemand die Spannung sehen will.' })
  if (req.rails.includes(3.3) || mcu) c.push({ id: 'pwrled', kind: 'extra', title: 'Betriebs-LED an 3,3 V', group: 'Bedienung', apply: withExtra('pwrled'),
    value: 'Auf einen Blick sehen, ob Spannung anliegt – bei der Inbetriebnahme und der Fehlersuche vor Ort.',
    skip: 'Im Akkubetrieb mit langem Tiefschlaf (zieht dauerhaft 1,3 mA) oder in einem geschlossenen Gehäuse.' })
  if (mcu && !f.has('led')) c.push({ id: 'led', kind: 'feature', title: 'Status-LED am GPIO', group: 'Bedienung', apply: r => ({ ...r, features: [...new Set([...r.features, 'led' as const])], counts: { ...r.counts, led: Math.max(1, r.counts.led) } }),
    value: 'Die Firmware zeigt WLAN-Verbindung, Fehler oder „läuft" an – ohne Rechner.',
    skip: 'Wenn ohnehin ein Display oder die App den Zustand zeigt.' })
  if (mcu) c.push({ id: 'button', kind: 'extra', title: 'Taster für die Bedienung', group: 'Bedienung', apply: withExtra('button'),
    value: 'Vor Ort bedienen ohne App: Modus wechseln, quittieren, WLAN-Einrichtung starten, Werksreset.',
    skip: 'Wenn alles über App oder Bus gesteuert wird.' })
  if (f.has('can') || f.has('rs485')) c.push({ id: 'busprotect', kind: 'extra', title: `Busschutz (TVS an ${f.has('can') ? 'CAN' : ''}${f.has('can') && f.has('rs485') ? ' und ' : ''}${f.has('rs485') ? 'RS-485' : ''})`, group: 'Schutz', apply: withExtra('busprotect'),
    value: 'Busleitungen verlassen das Gehäuse – ESD beim Stecken und Einkopplungen auf langen Leitungen zerstören sonst den Transceiver.',
    skip: 'Wenn der Bus nur innerhalb eines Gehäuses über wenige Zentimeter läuft.' })
  if (mcu) c.push({ id: 'signal', kind: 'extra', title: 'Signaleingang mit Schmitt-Trigger (Frequenz, Impulse)', group: 'Signal', apply: withExtra('signal'),
    value: `Macht aus Sinus, Dreieck oder verrauschten Impulsen ein sauberes Rechteck für den Hardware-Zähler des ESP32 – ohne ihn zählt ein GPIO an der Schwelle doppelt. Geschützt bis ±10 V, ab etwa ${SENS} V Spitze-Spitze.`,
    skip: 'Wenn das Signal schon ein sauberes 3,3-V-Rechteck ist (z. B. von einem Logikbaustein).' })
  if (mcu) c.push({ id: 'preamp', kind: 'extra', title: 'Vorverstärker für kleine Signale (≈ 20 dB)', group: 'Signal', apply: r => withExtra('signal')(withExtra('preamp')(r)),
    value: `Rund ${de(GAIN, 0)}-fache Verstärkung: Signale ab etwa ${SENS_PRE} V Spitze-Spitze statt ${SENS} V werden sicher gezählt – z. B. von Sensoren, Spulen oder schwachen Quellen. Bis einige MHz. Braucht den Signaleingang.`,
    skip: `Wenn die Signale ohnehin über ${SENS} V Spitze-Spitze groß sind; für HF über 10 MHz reicht diese Stufe nicht (dann LNA).` })
  if (mcu) c.push({ id: 'sma', kind: 'extra', title: 'SMA-Buchse statt Stiftleiste am Signaleingang', group: 'Signal', apply: r => withExtra('signal')(withExtra('sma')(r)),
    value: 'Abgeschirmte Koaxverbindung: weniger Störungen, Messkabel und Adapter (BNC, Tastkopf) passen direkt. Braucht den Signaleingang.',
    skip: 'Für langsame Signale oder wenn das Signal fest auf der Platine verdrahtet wird.' })
  if (mcu) c.push({ id: 'inputs', kind: 'extra', title: `Eingänge für ${dc && req.power.vMax <= 16 ? '12' : '24'}-V-Signale (Optokoppler)`, group: 'Signal', apply: r => ({ ...withExtra('inputs')(r), counts: { ...r.counts, input: r.counts.input || 4 } }),
    value: 'Endschalter, Taster, Näherungsschalter oder SPS-Ausgänge sicher anschließen: galvanisch getrennt, mit sauberer Schaltschwelle und Verpolschutz – ohne Risiko für den ESP32.',
    skip: 'Wenn nur 3,3-V-Signale direkt von der Platine kommen.' })
  if (mcu && !f.has('i2c')) c.push({ id: 'i2c', kind: 'feature', title: 'I²C-Anschluss für Sensoren', group: 'Messen', apply: r => ({ ...r, features: [...new Set([...r.features, 'i2c' as const])] }),
    value: 'Temperatur-, Feuchte-, Licht- oder Stromsensoren als fertige Module anstecken – zwei Pull-ups und eine Stiftleiste.',
    skip: 'Wenn kein Sensor geplant ist.' })
  // ohne Baustein – nur vormerken
  c.push(
    { id: 'hint:tcxo', kind: 'hint', title: 'TCXO als genaue Zeitbasis', group: 'Genauigkeit', hint: [1, 3, 'TCXO 10–26 MHz, ±0,5–2,5 ppm (z. B. SiT5356, ASTX-H11)'],
      value: 'Die Frequenzmessung wird so genau wie die Zeitbasis: Der Quarz des Moduls hat ±10 ppm und driftet mit der Temperatur – ein TCXO am zweiten Zähleingang bringt ±0,5–2,5 ppm (reziprokes Zählen).',
      skip: 'Wenn ±0,01 % (100 ppm) Genauigkeit reichen oder gegen ein Referenzsignal abgeglichen wird.' },
    { id: 'hint:prescaler', kind: 'hint', title: 'Vorteiler für Frequenzen über 20 MHz', group: 'Signal', hint: [0.3, 6, '74LVC1G74 (÷2) bis ÷64-Teiler (z. B. ADF4007/MB506) für GHz'],
      value: 'Teilt hohe Frequenzen vor dem Zähler herunter – der ESP32 zählt sicher nur bis rund 20 MHz.',
      skip: 'Wenn die Signale unter 20 MHz bleiben.' },
    { id: 'hint:lna', kind: 'hint', title: 'HF-Verstärker (LNA/MMIC) mit 50-Ω-Leitung', group: 'Signal', hint: [1.5, 5, 'MMIC wie PGA-103+, BGA2869 oder SPF5189Z, 50-Ω-Koplanarleitung'],
      value: 'Für Antennensignale und HF über 10 MHz: 15–25 dB rauscharm, breitbandig bis in den GHz-Bereich.',
      skip: `Wenn nur Signale unter einigen MHz oder über ${SENS_PRE} V Spitze-Spitze gemessen werden.` },
    { id: 'hint:generator', kind: 'hint', title: 'Signalerzeugung (Si5351 oder AD9833)', group: 'Signal', hint: [1, 8, 'Si5351A (3 Taktausgänge 8 kHz–160 MHz, I²C) oder AD9833 (Sinus/Dreieck bis 12,5 MHz, SPI)'],
      value: 'Die Platine kann selbst Frequenzen ausgeben – als Taktquelle, zum Testen oder Wobbeln.',
      skip: 'Wenn nur gemessen wird.' },
    { id: 'hint:adc16', kind: 'hint', title: 'Externer 16-Bit-ADC (ADS1115)', group: 'Genauigkeit', hint: [1.5, 4, 'ADS1115 über I²C, 4 Eingänge, interne Referenz'],
      value: 'Messwerte auf ±0,1–0,5 % statt ±2–5 % mit dem ADC des ESP32; differentielle Eingänge.',
      skip: 'Wenn Trends oder grobe Werte genügen.' },
    { id: 'hint:currentmon', kind: 'hint', title: 'Strom- und Leistungsmessung (INA219/INA226)', group: 'Messen', hint: [0.8, 3, 'INA219 oder INA226 mit Messwiderstand, I²C'],
      value: 'Strom, Spannung und Leistung digital messen – Verbrauch protokollieren, Überlast oder blockierte Motoren erkennen.',
      skip: 'Wenn der Verbrauch keine Rolle spielt.' },
    { id: 'hint:rtc', kind: 'hint', title: 'Echtzeituhr mit Pufferbatterie', group: 'Später', hint: [0.6, 2, 'PCF8563 oder RV-3028 mit Knopfzelle oder Supercap'],
      value: 'Richtige Uhrzeit auch ohne WLAN und nach Stromausfall – für Zeitstempel und Zeitpläne.',
      skip: 'Wenn das Gerät immer im WLAN ist (Zeit per NTP).' },
    { id: 'hint:isolation', kind: 'hint', title: 'Galvanisch getrennter Bus', group: 'Schutz', hint: [3, 8, 'ISO1050 (CAN) oder ADM2587E (RS-485 mit eigener Versorgung)'],
      value: 'Trennt die Massen verschiedener Geräte – keine Ausgleichsströme über die Busleitung, robuster in Anlagen.',
      skip: 'Wenn alle Geräte an derselben Versorgung und Erde hängen.' },
    { id: 'hint:testpoints', kind: 'hint', title: 'Prüfpunkte für Inbetriebnahme und Service', group: 'Später', hint: [0, 0, 'nach dem Entwurf mit dem Werkzeug „Prüfpunkte" setzen – nur Kupferflächen'],
      value: 'GND, 3,3 V und Eingang mit Tastspitze oder Federstift abgreifen – spart Zeit bei Inbetriebnahme und Reparatur.',
      skip: 'Bei sehr kleinen Platinen ohne Platz.' }
  )
  return c
}

// ---------- Regeln ----------

const LNA_NOT_PREAMP = 'Du hast einen LNA genannt – diese Stufe (MMBT3904, ≈ 20 dB) reicht nur bis einige MHz. Für deine Frequenzen ist der HF-Verstärker (LNA) vorgemerkt.'
/** Welche Kandidaten gezeigt werden (true) und welche davon vorab angehakt sind – mit Begründung für diesen Auftrag. */
function rule(id: string, req: Requirements, tp: Set<string>): { show: boolean; rec: boolean; why: string } {
  const f = new Set(req.features), x = new Set(req.extras ?? []), v = req.power.vMax
  const no = { show: false, rec: false, why: '' }
  // nur Signale erzeugen, nichts zählen oder messen: keine Hinweise fürs genaue Messen
  const genOnly = tp.has('generator') && !tp.has('count')
  switch (id) {
    case 'protect': {
      const nom = Math.round(v / 1.1)
      const why = tp.has('vehicle') ? 'Im Fahrzeug kommen Spannungsspitzen und Einbrüche aus dem Bordnetz.' : tp.has('industry') ? `An ${nom} V in einer Anlage sind Schaltspitzen und lange Leitungen normal.` : f.has('load') || f.has('motor') ? 'Lasten und Motoren erzeugen beim Abschalten Spitzen auf der Versorgung.' : 'Die Versorgung kommt über eine Klemme von außen.'
      return { show: true, rec: tp.has('vehicle') || tp.has('industry') || tp.has('cable') || v > 14 || f.has('load') || f.has('motor'), why }
    }
    case 'vsense': return tp.has('battery') ? { show: true, rec: true, why: 'Akkubetrieb: ohne Messung weiß die Firmware nicht, wann die Zelle leer ist.' }
      : tp.has('vehicle') ? { show: true, rec: true, why: 'Im Fahrzeug schwankt die Spannung stark (Anlassen, Laden).' }
      : req.power.source === 'dc' ? { show: true, rec: false, why: 'Die Versorgung kommt von außen – Unterspannung lässt sich so erkennen.' } : tp.has('measure') ? { show: true, rec: false, why: 'Passt zu einem Messgerät.' } : no
    case 'pwrled': return x.has('pwrled') ? no : tp.has('industry') ? { show: true, rec: true, why: 'In Anlagen gehört eine Betriebsanzeige dazu – der Elektriker sieht sofort, ob Spannung anliegt.' } : { show: true, rec: false, why: 'Billigste Hilfe bei der Inbetriebnahme.' }
    case 'led': return { show: true, rec: !x.has('pwrled') && !tp.has('battery'), why: 'Es ist noch keine Anzeige vorgesehen.' }
    case 'button': return x.has('button') ? no : { show: true, rec: tp.has('ui'), why: tp.has('ui') ? 'Du hast Bedienung vor Ort erwähnt.' : 'Für Bedienung vor Ort.' }
    case 'busprotect': return no   // gehört bei CAN und RS-485 immer dazu (plan.ts)
    case 'signal': return !tp.has('freq') ? no : genOnly ? { show: true, rec: false, why: 'Falls die Platine auch Frequenzen messen soll.' }
      : { show: true, rec: true, why: 'Für Frequenz- oder Impulsmessung braucht der Zähler ein sauberes Rechteck.' }
    case 'preamp': return !tp.has('freq') || genOnly ? no
      : tp.has('fast') ? { show: true, rec: false, why: tp.has('lna') ? LNA_NOT_PREAMP : 'Diese Stufe reicht nur bis einige MHz – für deine Frequenzen eher den HF-Verstärker (LNA) vorsehen.' }
      : { show: true, rec: tp.has('weak'), why: tp.has('weak') ? `Du misst kleine Signale – ohne Verstärkung reicht die Empfindlichkeit (etwa ${SENS} V Spitze-Spitze) nicht.` : `Falls die Signale kleiner als ${SENS} V Spitze-Spitze sind.` }
    case 'sma': return tp.has('freq') ? { show: true, rec: tp.has('hf') || tp.has('precision'), why: tp.has('hf') || tp.has('precision') ? 'Für HF und Messgeräte gehört das Signal auf eine abgeschirmte Buchse.' : 'Für Messkabel und Adapter.' } : no
    case 'inputs': return tp.has('industry') || tp.has('inputs') ? { show: true, rec: tp.has('inputs'), why: tp.has('inputs') ? 'Du willst Schalter oder Sensoren einlesen.' : 'In Anlagen kommen Signale meist mit 24 V.' } : no
    case 'i2c': return tp.has('sensor') ? { show: true, rec: true, why: 'Du hast Sensoren erwähnt.' } : tp.has('measure') ? { show: true, rec: false, why: 'Für Sensoren als steckbare Module.' } : no
    case 'hint:tcxo': return tp.has('freq') && !genOnly ? { show: true, rec: tp.has('precision'), why: tp.has('precision') ? 'Du willst genau messen – die Zeitbasis bestimmt die Genauigkeit.' : 'Für ein genaues Frequenzmessgerät.' } : no
    case 'hint:prescaler': return tp.has('freq') && !genOnly && (tp.has('veryfast') || tp.has('hf')) ? { show: true, rec: tp.has('veryfast'), why: tp.has('veryfast') ? 'Die genannten Frequenzen liegen über dem, was der Zähler des ESP32 schafft.' : 'Falls die HF-Signale über 20 MHz liegen.' } : no
    case 'hint:lna': return tp.has('hf') || (tp.has('fast') && tp.has('freq')) ? { show: true, rec: tp.has('weak') && (tp.has('hf') || tp.has('fast')), why: tp.has('hf') ? 'Antennen- und HF-Signale sind klein und brauchen eine 50-Ω-Leitung.' : 'Über 10 MHz reicht der einfache Vorverstärker nicht – falls die Signale klein sind.' } : no
    case 'hint:generator': return tp.has('generator') ? { show: true, rec: true, why: 'Du willst Frequenzen ausgeben – dafür gibt es noch keinen Baustein.' } : no
    case 'hint:adc16': return tp.has('analog') ? { show: true, rec: tp.has('precision'), why: tp.has('precision') ? 'Genaue Messwerte brauchen mehr als den ADC des ESP32.' : 'Falls die Messwerte genauer als ±2–5 % sein sollen.' } : no
    case 'hint:currentmon': return tp.has('current') ? { show: true, rec: false, why: tp.has('battery') ? 'Im Akkubetrieb zeigt die Strommessung die Laufzeit.' : 'Du willst Strom oder Leistung wissen.' } : no
    case 'hint:rtc': return tp.has('time') ? { show: true, rec: true, why: 'Zeitstempel oder Zeitpläne brauchen eine Uhr, die Stromausfälle übersteht.' } : no
    case 'hint:isolation': return tp.has('industry') && (f.has('can') || f.has('rs485')) ? { show: true, rec: false, why: 'Geräte in einer Anlage hängen oft an verschiedenen Massen.' } : no
    case 'hint:testpoints': return tp.has('industry') || tp.has('measure') ? { show: true, rec: false, why: 'Erleichtert Messung und Service.' } : no
  }
  return no
}

/** Gilt die Ergänzung schon (vom Nutzer genannt)? */
function present(id: string, req: Requirements): boolean {
  if ((EXTRAS as string[]).includes(id)) return !!req.extras?.includes(id as Extra)
  if (id === 'led' || id === 'i2c') return req.features.includes(id)
  return !!req.todo?.some(t => t.startsWith(id))
}

/**
 * Vorschläge für diese Anforderungen. Ausdrücklich Gewünschtes steht angehakt mit „von dir gewünscht" dabei (abwählbar),
 * dann die passenden Ergänzungen nach Regeln. declined: früher abgelehnte Vorschläge (bei Nachträgen nicht erneut anbieten).
 */
export function suggest(req: Requirements, text = req.summary, declined: string[] = []): SuggestResult {
  const tp = topics(req, text), all = candidates(req)
  const shown: { c: Cand; rec: boolean; why: string; asked: boolean }[] = []
  for (const c of all) {
    const r = decide(c.id, req, tp, text)
    if (!r.show || (declined.includes(c.id) && !r.asked)) continue
    shown.push({ c, ...r })
  }
  // Kosten ohne Überschneidung: was selbst zur Wahl steht, rechnet jeder Vorschlag nur einmal (siehe costBase)
  const listed = new Set(shown.map(x => x.c.id))
  const list = shown.map(x => build(x.c, req, x.rec, x.why, x.asked, listed))
  return { list: sortSuggestions(closeRecommended(list)), ideas: [], topics: [...tp] }
}

// „LNA", „HF-Verstärker", „rauscharmer Verstärker" – der Parser macht daraus den einfachen Vorverstärker
const LNA_WORDS = /\blna\b(?:[- ]?(?:verstärker|amplifier)\w*)?|low[- ]noise(?:[- ]?amplifier\w*)?|rauscharm\w*\s+verstärk\w*|(?:\bhf|\brf)[- ]?(?:verstärker|amplifier)\w*/g
/** Gezeigt, vorab angehakt, Begründung – und ob es als „von dir gewünscht" gilt. */
function decide(id: string, req: Requirements, tp: Set<string>, text: string): { show: boolean; rec: boolean; why: string; asked: boolean } {
  const asked = present(id, req)
  if (id === 'preamp' && asked) {
    // Die Stufe (MMBT3904, ≈ 20 dB) reicht nur bis einige MHz. Kam sie nur aus „LNA" oder „kleine Signale" und sind die
    // Frequenzen höher, ist sie nicht das Gewünschte: nicht angehakt, mit Warnung – der HF-Verstärker steht als Hinweis dabei.
    const named = /vorverst|preamp|verstärker|amplifier/.test(text.toLowerCase().replace(LNA_WORDS, ' '))
    if (!named && (tp.has('fast') || (tp.has('lna') && tp.has('rf'))))
      return { show: true, rec: false, asked: false, why: tp.has('lna') ? LNA_NOT_PREAMP : 'Diese Stufe reicht nur bis einige MHz – für deine Frequenzen eher den HF-Verstärker (LNA) vorsehen.' }
    if (tp.has('fast')) return { show: true, rec: true, asked: true, why: 'Von dir gewünscht – diese Stufe reicht aber nur bis einige MHz; für deine Frequenzen eher den HF-Verstärker (LNA) vorsehen.' }
    if (tp.has('lna')) return { show: true, rec: true, asked: true, why: 'Von dir gewünscht (LNA): Diese Stufe verstärkt bis einige MHz – für HF darüber ist der HF-Verstärker (LNA) vorgemerkt.' }
  }
  if (id === 'hint:lna' && tp.has('lna')) return { show: true, rec: true, asked: true, why: 'Von dir gewünscht (LNA): Für HF-Signale braucht es einen rauscharmen MMIC mit 50-Ω-Leitung – dafür gibt es noch keinen Baustein.' }
  if (asked) return { show: true, rec: true, asked: true, why: 'Von dir gewünscht.' }
  return { ...rule(id, req, tp), asked: false }
}

// ---------- Abhängigkeiten ----------

/** Was eine Ergänzung voraussetzt: Vorverstärker und SMA-Buchse gibt es nur am Signaleingang. */
const REQUIRES: Record<string, string[]> = { preamp: ['signal'], sma: ['signal'] }
const SHORT: Record<string, string> = { signal: 'Signaleingang' }
const dependentsOf = (id: string) => Object.keys(REQUIRES).filter(k => REQUIRES[k].includes(id))
/** Auswahl samt allem, was die gewählten Ergänzungen voraussetzen. */
export function withRequirements(pick: string[]): string[] {
  const out = new Set(pick)
  for (const id of pick) for (const q of REQUIRES[id] ?? []) out.add(q)
  return [...out]
}
/**
 * Auswahl für Aufrufer, die nur Neues nennen (MCP suggest_design): ausdrücklich Gewünschtes (asked) bleibt, außer es steht
 * in drop; mit einer abgewählten Voraussetzung gehen die von ihr abhängigen mit, Voraussetzungen des Gewählten kommen dazu.
 */
export function resolvePick(list: Suggestion[], pick: string[], drop: string[] = []): string[] {
  const gone = new Set(drop)
  for (const id of drop) for (const k of dependentsOf(id)) gone.add(k)
  return withRequirements([...pick, ...list.filter(s => s.asked).map(s => s.id)].filter(id => !gone.has(id)))
}
/** Wer angehakt ist, hakt seine Voraussetzungen mit an (sonst stimmt die Summe der Kosten nicht). */
function closeRecommended(list: Suggestion[]): Suggestion[] {
  for (const s of list) if (s.recommended) for (const q of s.requires ?? []) { const r = list.find(x => x.id === q); if (r) r.recommended = true }
  return list
}
/**
 * Basis für die Kosten eines Vorschlags: ohne ihn und ohne, was von ihm abhängt (der Signaleingang rechnet weder Vorverstärker
 * noch Buchse mit); dazu, was er voraussetzt, sofern das selbst zur Wahl steht oder schon gilt – dann stehen dessen Kosten dort.
 */
function costBase(c: Cand, req: Requirements, listed: Set<string>): { base: Requirements; next: Requirements; shared: string[]; included: string[] } {
  const need = REQUIRES[c.id] ?? [], shared = need.filter(q => listed.has(q) || present(q, req))
  const withShared = (r: Requirements) => shared.reduce((x, q) => candidates(x).find(k => k.id === q)?.apply?.(x) ?? x, r)
  let pre = req
  for (const id of dependentsOf(c.id)) pre = removeOne(pre, id)
  const base = withShared(removeOne(pre, c.id))
  // schon gewünscht: so wie gewünscht (z. B. 3 Status-LEDs), sonst so, wie der Vorschlag es einbauen würde
  return { base, next: present(c.id, req) ? withShared(pre) : c.apply!(base), shared, included: need.filter(q => !shared.includes(q)) }
}

function build(c: Cand, req: Requirements, rec: boolean, why: string, asked: boolean, listed: Set<string>): Suggestion {
  let cost: SuggestCost, card = { title: c.title, value: c.value }
  const requires = c.kind !== 'hint' ? REQUIRES[c.id] : undefined
  if (c.kind === 'hint') cost = hintCost(c.hint![0], c.hint![1], c.hint![2])
  else {
    try {
      const { base, next, shared, included } = costBase(c, req, listed)
      cost = costOf(base, next)
      // Eingangsschutz: PTC nur, wenn sie für den Eingangsstrom dieses Entwurfs passt – sonst TVS und Schmelzsicherung im Halter
      if (c.id === 'protect') card = protectCard(planDesign(next).blocks.some(b => b.block.id === 'protect' && b.block.parts.some(p => /Polyfuse/.test(p.symbol))))
      const name = (ids: string[]) => ids.map(q => SHORT[q] ?? q).join(', ')
      const open = shared.filter(q => !present(q, req))
      const note = [open.length ? `braucht den ${name(open)} (dessen Kosten stehen dort)` : '', included.length ? `samt ${name(included)}` : ''].filter(Boolean).join(' · ')
      if (note) cost = { ...cost, detail: cost.detail ? `${cost.detail} · ${note}` : note }
    } catch { cost = { perBoard: 0, oneTime: 0, parts: 0, area: 0, detail: 'Kosten nicht berechenbar', estimated: true } }
  }
  return { id: c.id, kind: c.kind, title: card.title, group: c.group, why, value: card.value, skip: c.skip, cost, ...(requires ? { requires: [...requires] } : {}), recommended: rec, ...(asked ? { asked } : {}), by: 'regel' }
}
const ORDER: SuggestGroup[] = ['Schutz', 'Signal', 'Messen', 'Genauigkeit', 'Bedienung', 'Später']
const sortSuggestions = (l: Suggestion[]) => l.sort((a, b) => ORDER.indexOf(a.group) - ORDER.indexOf(b.group) || Number(b.recommended) - Number(a.recommended) || Number(a.kind === 'hint') - Number(b.kind === 'hint'))

/** Anforderungen ohne genau diese Ergänzung. */
function removeOne(req: Requirements, id: string): Requirements {
  if (id === 'led') return { ...req, features: req.features.filter(f => f !== 'led'), counts: { ...req.counts, led: 0 } }
  if (id === 'i2c') return { ...req, features: req.features.filter(f => f !== 'i2c') }
  return { ...req, extras: (req.extras ?? []).filter(e => e !== id) }
}
/** Anforderungen ohne diese Ergänzung und ohne, was von ihr abhängt (ohne Signaleingang kein Vorverstärker, keine Buchse). */
function remove(req: Requirements, id: string): Requirements {
  let r = req
  for (const k of [id, ...dependentsOf(id)]) r = removeOne(r, k)
  return r
}

/**
 * Auswahl übernehmen: angehakte Ergänzungen samt ihren Voraussetzungen dazu, abgewählte (auch gewünschte) weg, Hinweise
 * vormerken, „Sonstiges" lesen. pick ist die ganze Auswahl über list – wer nur Neues nennt, nimmt vorher resolvePick.
 */
export function applySuggestions(req: Requirements, list: Suggestion[], pick: string[], other = ''): Requirements {
  const on = new Set(withRequirements(pick))
  let r: Requirements = { ...req, features: [...req.features], counts: { ...req.counts }, extras: [...(req.extras ?? [])] }
  for (const s of list) {
    if (s.kind === 'hint') continue
    const c = candidates(r).find(x => x.id === s.id)
    if (on.has(s.id) && !present(s.id, r) && c?.apply) r = c.apply(r)
    else if (!on.has(s.id) && present(s.id, r)) r = remove(r, s.id)
  }
  // Hinweise: angehakte vormerken (je Kennung einmal), abgewählte aus den Vormerkungen nehmen
  const hints = list.filter(s => s.kind === 'hint'), id = (t: string) => t.split(' ')[0]
  const todo = hints.filter(s => on.has(s.id)).map(s => `${s.id} ${s.title}: ${s.value} Richtwert ${fmtCost(s.cost)}. (${s.cost.detail})`)
  const keep = (r.todo ?? []).filter(t => !hints.some(s => s.id === id(t)))
  if (keep.length || todo.length) r.todo = [...keep, ...todo]; else delete r.todo
  if (!r.extras?.length) delete r.extras
  r = applyAnswer(r, 'qty', String(r.qty))   // normalisieren (Versorgungen, Zählungen)
  // „Sonstiges": wie ein Nachtrag lesen („noch zwei Taster", „ohne Status-LED")
  if (other.trim()) r = reviseRequirements(r, other.trim())
  return r
}

const usd = (v: number) => (Math.round(Math.abs(v) * 100) / 100).toFixed(2).replace('.', ',')
/** Mehrkosten je Platine: „+0,17 $", unter einem Cent in Worten, Richtwerte als Spanne */
export function costLabel(c: Pick<SuggestCost, 'perBoard' | 'perBoardHi'>): string {
  if (c.perBoardHi !== undefined) return c.perBoardHi === 0 ? 'kostenlos' : `${usd(c.perBoard)}–${usd(c.perBoardHi)} $`
  return c.perBoard === 0 ? 'ohne Mehrkosten' : Math.abs(c.perBoard) < 0.005 ? 'unter 0,01 $' : `${c.perBoard < 0 ? '−' : '+'}${usd(c.perBoard)} $`
}
/** Kosten als kurzer Text: „+0,12 $ je Platine, einmalig 3 $". */
export function fmtCost(c: SuggestCost): string {
  const l = costLabel(c), per = /\$$/.test(l) ? l + ' je Platine' : l
  return per + (c.oneTime && c.perBoardHi !== 0 ? `, einmalig ${usd(c.oneTime)} $` : '')
}

/** Antwort aus dem Entwurfsfenster: JSON {pick, other} – oder Text (Rückfrage über MCP, Härtetest). */
export function parseChoice(answer: string, list: Suggestion[]): { pick: string[]; other: string; cancel: boolean } {
  const a = answer.trim()
  // gewählt wird immer samt Voraussetzungen (Vorverstärker → Signaleingang), nur Kennungen aus der Liste
  const sel = (ids: string[]) => withRequirements(ids.filter(id => list.some(s => s.id === id))).filter(id => list.some(s => s.id === id))
  try {
    const j = JSON.parse(a) as { pick?: unknown; other?: unknown }
    if (j && Array.isArray(j.pick)) return { pick: sel(j.pick.map(String)), other: typeof j.other === 'string' ? j.other : '', cancel: false }
  } catch { /* Text */ }
  if (/^abbrech/i.test(a)) return { pick: [], other: '', cancel: true }
  const rec = sel(list.filter(s => s.recommended).map(s => s.id))
  if (/^(ohne|keine|nein|nichts)/i.test(a)) return { pick: sel(list.filter(s => s.asked).map(s => s.id)), other: '', cancel: false }
  if (/^(empfohlen|ja|ok|übernehmen|so|passt)/i.test(a) || !a) return { pick: rec, other: '', cancel: false }
  if (/^alle/i.test(a)) return { pick: list.map(s => s.id), other: '', cancel: false }
  // freier Text: Empfohlenes plus, was darin steht
  return { pick: rec, other: a, cancel: false }
}

// ---------- Sprachmodell ----------

/** JSON-Schema für die Empfehlung des Modells: nur Kennungen aus der Kandidatenliste. */
export function suggestSchema(ids: string[]): object {
  return {
    type: 'object',
    properties: {
      recommend: { type: 'array', items: { type: 'object', properties: { id: { type: 'string', enum: ids }, why: { type: 'string' } }, required: ['id', 'why'] } },
      ideas: { type: 'array', items: { type: 'string' } }
    },
    required: ['recommend', 'ideas']
  }
}
/** Aufgabe für das Modell: Auftrag, Anforderungen und alle passenden Kandidaten. */
export function suggestPrompt(text: string, req: Requirements): { prompt: string; ids: string[] } {
  const all = candidates(req)
  const lines = all.map(c => `- ${c.id}: ${c.title} – ${c.value}`)
  return {
    ids: all.map(c => c.id),
    prompt: [
      'Du bist erfahrener Elektronikentwickler und denkst für den Kunden mit. Lies den Auftrag für eine Leiterplatte und empfiehl aus der Liste die Ergänzungen, die für genau dieses Gerät echten Mehrwert bringen (Schutz, Messgenauigkeit, Bedienung, Zuverlässigkeit).',
      'Regeln: Nur Kennungen aus der Liste. Je Empfehlung ein kurzer Satz „warum für dieses Gerät" (höchstens 25 Wörter, Deutsch, „du"). Nichts empfehlen, was der Auftrag ausschließt. Lieber wenige gute als viele.',
      'ideas: höchstens 3 weitere kurze Ideen (je ein Satz), die nicht in der Liste stehen und für dieses Gerät wichtig wären (z. B. Gehäuse, Normen, Sensoren) – keine erfundenen Bauteilnummern.',
      '',
      `Auftrag: ${text}`,
      `Erkannt: Versorgung ${req.power.source} ${req.power.vMin}–${req.power.vMax} V, ${req.mcu === 'none' ? 'ohne Mikrocontroller' : controllerShort(req.mcu)}, Funktionen: ${req.features.join(', ') || 'keine'}${req.extras?.length ? ', Ergänzungen: ' + req.extras.join(', ') : ''}`,
      '',
      'Liste:',
      ...lines,
      '',
      'Antwort nur als JSON: {"recommend":[{"id":"…","why":"…"}],"ideas":["…"]}'
    ].join('\n')
  }
}
/**
 * Empfehlungen des Modells einarbeiten: gezeigte Vorschläge werden angehakt (Begründung des Modells), passende, aber von den
 * Regeln nicht gezeigte kommen dazu. Unbekannte Kennungen fallen weg; Ideen nur als Text (ungeprüft, zum Vormerken).
 */
export function mergeModel(res: SuggestResult, raw: unknown, req: Requirements, declined: string[] = []): SuggestResult {
  const o = raw && typeof raw === 'object' ? raw as { recommend?: unknown; ideas?: unknown } : {}
  // nur Objekte – null, Zahlen oder Text in der Liste fallen weg statt den ganzen Abgleich abzubrechen
  const recs = (Array.isArray(o.recommend) ? o.recommend : []).filter((r): r is Record<string, unknown> => !!r && typeof r === 'object')
  // Kopien: res bleibt unverändert, falls der Aufrufer bei einem Fehler doch die festen Regeln zeigt
  const all = candidates(req), list = res.list.map(s => ({ ...s }))
  const add: { c: Cand; why: string }[] = []
  for (const r of recs) {
    const id = typeof r.id === 'string' ? r.id : '', why = (typeof r.why === 'string' ? r.why : '').trim().slice(0, 240)
    const c = all.find(x => x.id === id)
    if (!c || declined.includes(id)) continue
    const have = list.find(s => s.id === id)
    if (have) { if (!have.asked) { have.recommended = true; if (why) { have.why = why; have.by = 'modell' } } }
    else if (!add.some(a => a.c.id === id)) add.push({ c, why })
  }
  // neue Kandidaten erst bauen, wenn feststeht, was alles zur Wahl steht (Kosten ohne Überschneidung)
  const listed = new Set([...list.map(s => s.id), ...add.map(a => a.c.id)])
  for (const a of add) list.push({ ...build(a.c, req, true, a.why || 'Empfehlung des Sprachmodells.', false, listed), by: 'modell' })
  const ideas = (Array.isArray(o.ideas) ? o.ideas : []).filter((s): s is string => typeof s === 'string' && s.trim().length > 8).map(s => s.trim().slice(0, 200)).slice(0, 3)
  return { list: sortSuggestions(closeRecommended(list)), ideas, topics: res.topics }
}
