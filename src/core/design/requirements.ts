// Anforderungen an einen Entwurf: was die Platine können soll, in einer festen Form, mit der die Architektur (plan.ts)
// deterministisch arbeiten kann. Quelle ist entweder die strukturierte Ausgabe eines Sprachmodells (REQUIREMENTS_SCHEMA,
// danach coerceRequirements) oder der Stichwort-Parser hier als Rückfall – kleine lokale Modelle liefern nicht immer
// sauberes JSON. Was nicht sicher erkannt ist, fragt der Ablauf über openQuestions nach, statt still zu raten.

import { hideRated, isRated, kiloVolts, thousands } from './division'
import { ntcIn } from './fnValues'
import { PIXEL_KEY, pixelByVolts, STRIP_MAX, stripIn, stripOuts, withoutStripOuts } from './pixels'
import { availableControllers, availableText, controllerById, controllerFromValue, controllerShort, controllerSpec, COUNTED_PART, DEFAULT_MCU, findController, isAvailable, MCU_IDS, MCU_NONE as NO_MCU, PICO_2_WHAT, replacements } from './controllers'
import { REV_PARALLEL, revpolMaxAmps } from './entry'
import { DRV8871, driverTemp, motorDriver, motorRunAmps } from './modules'
import { ESC_MAX } from './esc'
import { F_PWM, highSideDesign, highSideMaxAmps, lowsideFet, lowsideMax, NFETS } from './loads'
import { countOrder } from './countOrder'
import { unitDigits } from './numberWords'
import { spare } from './spread'
import { RELAY_MAX_A } from './relay'
import { surgeVolts } from './extras'
import { ANA_KEY, type NtcR, IO_IDS, IO_MAX, IO_NAMES, ioCount, ioPins, readIo, STEPPERS, type AnaRange, type IoId, type StepperType } from './io'
import { bridgeFits, T_JUNCTION, VNH5019 } from './bridge'
import { SENSORS, senseFor } from './sense'
import { SCREWS } from '../edit/mountingHoles'
import { holesInText, type HoleWish } from './layout/holes'

export type PowerSource = 'usb' | 'dc' | 'battery'
/** Lastschalter gegen Masse (low: N-MOSFET schaltet Minus) oder gegen Plus (high: P-MOSFET schaltet Plus, Lasten an gemeinsamer Masse) */
export type SwitchSide = 'low' | 'high'
export type Feature = 'wifi' | 'usb-serial' | 'can' | 'rs485' | 'i2c' | 'motor' | 'led' | 'load' | 'lipo' | 'crystal'
/**
 * Ergänzungen: Teilschaltungen, die der Entwurf von sich aus vorschlägt (suggest.ts) oder die der Nutzer ausdrücklich nennt.
 * protect = Sicherung und TVS am Eingang, vsense = Eingangsspannung am ADC, pwrled = Betriebs-LED, button = Taster,
 * signal = Signaleingang mit Schmitt-Trigger (Frequenz, Impulse), preamp = Vorverstärker davor, sma = SMA-Buchse für den
 * Signaleingang, inputs = Eingänge für 24-V-/12-V-Signale über Optokoppler, busprotect = TVS an CAN/RS-485, env = Klimasensor BME280, imu = Lagesensor,
 * oled = Anschluss für ein I²C-OLED, sd = microSD-Halter, pixel = Datenausgang für adressierbare 5-V-LEDs.
 */
export type Extra = 'protect' | 'vsense' | 'pwrled' | 'button' | 'signal' | 'preamp' | 'sma' | 'inputs' | 'busprotect' | 'env' | 'imu' | 'oled' | 'sd' | 'pixel' | 'isense' | 'rfid' | IoId
export interface Requirements {
  name: string                       // Projektname, kurz
  summary: string                    // Satz des Nutzers
  power: { source: PowerSource; vMin: number; vMax: number }   // Eingangsspannung
  rails: number[]                    // gewünschte Versorgungen, z. B. [3.3] oder [5, 3.3]
  /** Kennung aus dem Controller-Katalog (controllers.ts) oder 'none'. Gebaut wird nur, wofür es einen Baustein gibt – sonst hält der Plan an. */
  mcu: string
  /** Im Auftrag gewünschter Controller, den der Baukasten nicht hat und der mit Zustimmung ersetzt wurde – bleibt als nicht umgesetzt in der Abdeckung */
  mcuWish?: string
  features: Feature[]
  /** wie viele; input = Optokoppler-Eingänge, button = Taster (nur mit den Ergänzungen „inputs" bzw. „button") */
  counts: { led: number; load: number; motor: number; input?: number; button?: number; /** LEDs an allen adressierbaren Streifen zusammen */ pixel?: number; /** Datenausgänge für adressierbare Streifen, fehlt = einer */ strip?: number } & Partial<Record<Exclude<IoId, 'estop'>, number>>
  loadCurrent?: number               // A je Lastausgang
  /** Stiftfolge des RC522-Lesemoduls: IRQ an Stift 5 (verbreitete Module) oder an Stift 1 (Joy-IT) */
  rfidPins?: 'irq5' | 'irq1'
  /** höchste Umgebungstemperatur (°C) aus der Antwort zum Einsatzort; fehlt = 40 */
  ambient?: number
  /** gewünschter Strom je Lastausgang, den kein Baustein schafft und der mit Zustimmung gesenkt wurde (A) */
  loadCurrentWish?: number
  /** Wo der Lastschalter sitzt: low = schaltet Minus (Lasten gemeinsam an Plus), high = schaltet Plus (Lasten an gemeinsamer Masse). Ohne Angabe: low. */
  switchSide?: SwitchSide
  /** gewünschte Schaltseite, die der Baukasten nicht hat und die mit Zustimmung ersetzt wurde */
  switchWish?: SwitchSide
  /** Lasten werden per PWM gedimmt bzw. geregelt (nicht nur ein/aus) */
  pwm?: boolean
  /**
   * Der Auftrag nennt Wechselspannung am Eingang (Trafo, „24 V AC"): Effektivwert in V, 0 = ohne Zahl. Solange das Feld
   * steht, hält der Plan an – Gleichrichter und Siebung gibt es im Baukasten nicht; die Antwort auf „acSupply" löst es auf.
   */
  acInput?: number
  motorVoltage?: number
  /** Relais auf der Platine statt Lastausgängen (relay.ts): höchster Strom je Kontakt in A, Kleinspannung bis 30 V */
  relayAmps?: number
  /** Spannung der Lasten (V), wenn der Auftrag sie nennt – die Lastklemmen führen die Eingangsspannung, geprüft wird, ob beides zusammenpasst */
  loadVoltage?: number
  /** Strom je Motor (A), wenn der Auftrag ihn nennt – geprüft gegen den Motortreiber (LIMITS.drv8833A) */
  motorCurrent?: number
  /** davon ausdrücklich dauernd bzw. beim Anlaufen oder Blockieren (A); fehlt beides, ist offen, was die Zahl meint */
  motorRun?: number
  motorPeak?: number
  /** single = Motoren laufen nur in einer Richtung (Propeller): ein MOSFET je Motor statt einer H-Brücke */
  motorDrive?: 'single'
  /** Strom, den die geregelte Schiene nach außen liefern soll (A), wenn der Auftrag ihn nennt – geprüft gegen LIMITS.railA (questions.ts) */
  railCurrent?: number
  /** Anschlüsse für fertige Regler (ESC) bürstenloser Motoren */
  esc?: number
  /** Der 5-V-Ausgang (BEC) von ESC 1 speist die Platine */
  escBec?: boolean
  /** Eingänge: dry = trockene Kontakte (Endschalter, Taster, Reed), aus der Platine gespeist; signal = fremde Signale, galvanisch getrennt */
  inputKind?: 'dry' | 'signal'
  /** Höchster Strom durch die Strommessung (A): Last hinter dem Messwiderstand; bestimmt Klemmen, Verpolschutz und Kupfer */
  senseCurrent?: number
  /** Bereich der Analogeingänge (V); ohne Angabe 0–3,3 V mit Speisung für Poti und Fühler */
  anaRange?: AnaRange
  /** Fühlerwert der NTC-Eingänge bei 25 °C (Ω); ohne Angabe 10 kΩ */
  ntcR?: NtcR
  /** Treibermodul am Steckplatz und Strom je Phase (A) */
  stepperType?: StepperType
  stepperCurrent?: number
  /** genannter Fühler an den NTC-Eingängen: Widerstand bei 25 °C (Ohm) und B-Wert (K) */
  ntcOhm?: number
  ntcBeta?: number
  /** Der Fühler kommt als Modul an den I²C-Stecker: so gewünscht oder so geantwortet, kein Ersatz für einen Sensor auf der Platine */
  sensorPlug?: true
  /** Strom aller adressierbaren LED-Streifen zusammen bei 5 V (A), wenn der Auftrag ihn nennt */
  pixelCurrent?: number
  board: { w?: number; h?: number; layers?: 2 | 4; /** Befestigungslöcher; n = 0: ausdrücklich keine */ holes?: HoleWish; /** Platine ist der Rahmen einer Drohne: Durchmesser der Motoren in mm */ frame?: { motor: number; /** nicht vom Nutzer genannt */ guessed?: boolean } }
  qty: number                        // Stückzahl für Preis
  /** Gewünschtes, das der Baukasten (noch) nicht bauen kann – je ein Satz; der Plan hält dann an, statt still etwas anderes zu bauen. */
  missing?: string[]
  /** gewählte Ergänzungen (Teilschaltungen aus dem Baukasten) */
  extras?: Extra[]
  /** Vorgemerkte Empfehlungen ohne Baustein – landen im Bericht als offene Punkte, halten den Entwurf nicht an */
  todo?: string[]
}
export interface Question { field: string; question: string; options: string[] }

export const FEATURES: Feature[] = ['wifi', 'usb-serial', 'can', 'rs485', 'i2c', 'motor', 'led', 'load', 'lipo', 'crystal']
export const EXTRAS: Extra[] = ['protect', 'vsense', 'pwrled', 'button', 'signal', 'preamp', 'sma', 'inputs', 'busprotect', 'env', 'imu', 'oled', 'sd', 'pixel', 'isense', 'rfid', ...IO_IDS]
/** Höchstzahlen der Ergänzungen mit Anzahl: Eingänge auf einer Klemme (8 + gemeinsamer Bezug), Taster */
export const INPUT_MAX = 8, BUTTON_MAX = 4
/** Grenzen der Bausteine (Datenblatt), gegen die Spannungen geprüft werden. */
export const LIMITS = {
  buck3v3: [3.8, 32], buck5v: [5.5, 32], drv8833: [2.7, 10.8], ams1117Max: 15, ldoDirectMax: 5.5,
  revpolVds: 30, lowsideA: 6.5, mcp73831Max: 6, cell: [3.0, 4.2],
  // Lastschalter Minus: AO3400A bis 2 A dauernd (an einer Zelle zwei parallel bis 4 A), darüber IRLR3636 im DPAK mit Gate-Treiber bis 6,5 A (loads.ts, NFETS). Eingang: der Verpolschutz
  // ist bis 30 V auslegbar (entry.ts).
  // Ströme (A, dauerhaft): USB-C ohne PD höchstens 3 A,
  // Schaltregler AP63200/AP63205 je 2 A, AMS1117 1 A, AP2112K 0,6 A; DRV8833 1,5 A Dauerstrom je H-Brücke (Spitze 2 A)
  usbA: 3, buckA: 2, /** stärkster Schaltregler (TPS54360B, entry.ts BUCK_HV.amps) */ railA: 3.5, ams1117A: 1, ap2112A: 0.6, drv8833A: 1.5,
  // Motoren: DRV8833 bis 10,8 V, darüber DRV8871 (1,5 A dauernd, Baukasten bis 30 V); in einer Drehrichtung ein AO3400A bis 1,9 A (modules.ts)
  motorVmax: 30, brushedA: 1.9
} as const
/** Ladeschluss- zu Nennspannung einer Li-Ion-Zelle (4,2 V / 3,7 V) – gilt auch für Packs aus mehreren Zellen. */
export const LIION_FULL = 4.2 / 3.7
/**
 * Was der Lastschalter im Baukasten kann. high = es gibt einen Baustein, der Plus schaltet (High-Side); solange das false
 * ist, hält ein solcher Wunsch den Plan an, statt still Minus zu schalten. Wer den Baustein ergänzt, stellt es hier um.
 */
export const LOAD_SWITCH: { high: boolean } = { high: true }
/**
 * Größter Strom je Lastausgang (A), den der Baukasten für diese Anforderungen schafft: Low-Side der AO3400A im SOT-23
 * (LIMITS.lowsideA), High-Side der P-MOSFET im TO-252 – dort aus Erwärmung und Eingangsspannung gerechnet (loads.ts);
 * 0 = bei diesem Eingang gar nicht.
 */
export function loadLimit(req: Pick<Requirements, 'switchSide' | 'pwm' | 'power'>): number {
  if (req.switchSide === 'high' && LOAD_SWITCH.high) return highSideMaxAmps(req.power.vMin, req.power.vMax, !!req.pwm)
  return lowsideMax(req.power.vMin)
}
/** Strom je Lastausgang (A, auf 0,5 A abgerundet), wenn alle zugleich über den Verpolschutz laufen; undefined ohne Gleichspannungseingang oder Lasten. */
export function sharedLoadLimit(req: Pick<Requirements, 'power' | 'features' | 'counts'>): number | undefined {
  if (req.power.source !== 'dc' || !req.features.includes('load') || !req.counts.load || req.power.vMax > LIMITS.revpolVds) return undefined
  return Math.floor((revpolMaxAmps(req.power.vMin, req.power.vMax) - 0.5) / req.counts.load * 2) / 2
}
/** Sichere GPIOs des ESP32-S3-WROOM-1 (ohne Strapping-Pins und USB) – die Zahl begrenzt, was die Platine steuern kann. */
export const SAFE_GPIO_COUNT = 23

const r1 = (v: number) => Math.round(v * 10) / 10
const r2 = (v: number) => Math.round(v * 100) / 100
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const num = (s: string) => parseFloat(s.replace(',', '.'))

/** Bereich für eine Nennspannung: Netzteil ±10 %, Akku von leer (75 %) bis frisch geladen (Li-Ion: 4,2/3,7 ≈ 114 %). */
function range(source: PowerSource, v: number, fromBattery = false): { source: PowerSource; vMin: number; vMax: number } {
  if (source === 'usb') return { source, vMin: 4.5, vMax: 5.5 }
  if (source === 'battery') return { source, vMin: LIMITS.cell[0], vMax: LIMITS.cell[1] }
  return fromBattery ? { source, vMin: r1(v * 0.75), vMax: r1(v * LIION_FULL) } : { source, vMin: r1(v * 0.9), vMax: r1(v * 1.1) }
}

export function defaultRequirements(summary = ''): Requirements {
  return {
    name: 'Entwurf', summary,
    power: range('usb', 5),
    rails: [3.3], mcu: DEFAULT_MCU, features: [],
    counts: { led: 0, load: 0, motor: 0 },
    board: {}, qty: 5
  }
}

/** Funktionen, die Steuersignale vom Mikrocontroller brauchen. */
const NEEDS_MCU: Feature[] = ['can', 'rs485', 'i2c', 'motor', 'led', 'load']

/**
 * Macht Felder widerspruchsfrei, die voneinander abhängen: Anzahl ↔ Funktion, Akku → Laderegler, 3,3 V für alles,
 * was daran hängt. Läuft nach Parser, Antworten und Modell-JSON gleichermaßen.
 */
function normalize(r: Requirements): Requirements {
  const f = new Set(r.features)
  const counts = { ...r.counts }
  for (const k of ['led', 'load', 'motor'] as const) {
    if (counts[k] > 0) f.add(k)
    else if (f.has(k)) counts[k] = k === 'motor' ? 2 : 1
  }
  if (r.power.source === 'battery') f.add('lipo')
  // WLAN gibt es im Baukasten nur mit dem ESP32-S3. Ein ausdrückliches „ohne Mikrocontroller" (Vorgabe ist esp32s3,
  // 'none' steht also nur nach einer Aussage des Nutzers da) wird nicht still überschrieben – die Prüfung meldet den Widerspruch.
  const mcu = r.mcu
  const rails = new Set(r.rails.map(v => r2(v)))
  // Ergänzungen: Vorverstärker und SMA-Buchse gehören zum Signaleingang; Anzahlen nur, wo die Ergänzung gewählt ist
  const x = new Set(r.extras ?? [])
  if (x.has('preamp') || x.has('sma')) x.add('signal')
  if (x.has('inputs')) counts.input = clamp(Math.round(counts.input || 4), 1, INPUT_MAX); else delete counts.input
  // Sensoren und Anzeige hängen am I²C-Bus, adressierbare LEDs an 5 V
  if (x.has('env') || x.has('imu') || x.has('oled') || x.has('isense')) f.add('i2c')
  if (x.has('pixel')) rails.add(5); else { delete counts.pixel; delete counts.strip }
  if (counts.strip !== undefined) { counts.strip = clamp(Math.round(counts.strip), 1, STRIP_MAX); if (counts.strip === 1) delete counts.strip }
  for (const id of IO_IDS) if (id !== 'estop') { if (x.has(id)) counts[id] = ioCount({ extras: [id], counts }, id); else delete counts[id] }
  if (x.has('button')) counts.button = clamp(Math.round(counts.button || 1), 1, BUTTON_MAX); else delete counts.button
  if (mcu !== NO_MCU || ['can', 'rs485', 'i2c'].some(k => f.has(k as Feature)) || ['vsense', 'pwrled', 'button', 'signal', 'inputs', 'sd', 'rfid', ...IO_IDS].some(k => x.has(k as Extra))) rails.add(3.3)
  const out: Requirements = { ...r, mcu, counts, features: FEATURES.filter(k => f.has(k)), rails: [...rails].sort((a, b) => b - a) }
  if (x.size) out.extras = EXTRAS.filter(k => x.has(k)); else delete out.extras
  // ersetzte Wünsche gelten nur, solange wirklich etwas anderes gebaut wird; Schaltseite und PWM gehören zu Lasten
  if (out.mcuWish === undefined || out.mcuWish === out.mcu) delete out.mcuWish
  if (!f.has('load')) { delete out.switchSide; delete out.switchWish; delete out.pwm; delete out.loadCurrentWish; delete out.loadVoltage; delete out.relayAmps }
  if (out.loadCurrentWish !== undefined && !(out.loadCurrentWish > (out.loadCurrent ?? 0))) delete out.loadCurrentWish
  if (out.switchWish === undefined || out.switchWish === (out.switchSide ?? 'low')) delete out.switchWish
  if (!out.pwm) delete out.pwm
  if (!f.has('motor') || !(out.motorCurrent! > 0)) delete out.motorCurrent
  if (!f.has('motor')) delete out.motorDrive
  if (!f.has('i2c') || x.has('env')) delete out.sensorPlug
  if (!out.motorCurrent) { delete out.motorRun; delete out.motorPeak }
  return out
}
/** normalize für andere Module (Nachträge in revise.ts) – dieselben Regeln wie nach Parser und Antworten. */
export const normalizeRequirements = normalize

// ---------- Tippfehler ----------

/**
 * Stichwörter, auf die offensichtliche Tippfehler gezogen werden („Realis" → „relais", „Frequnez" → „frequenz",
 * „Zahler" → „zähler"). Bewusst nur lange, eindeutige Fachwörter: Kurze Alltagswörter liegen zu dicht beieinander
 * („laden"/„lagen", „less"/„leds") – die korrigiert der Parser nicht, das Sprachmodell versteht sie ohnehin.
 */
const VOCAB = [
  'relais', 'motor', 'motoren', 'motorsteuerung', 'bluetooth', 'netzteil', 'batterie', 'versorgung', 'versorgt', 'spannung',
  'steuerung', 'ventil', 'ventile', 'magnetventil', 'magnetventile', 'lüfter', 'pumpe', 'pumpen', 'frequenz', 'frequenzen',
  'frequenzzähler', 'zähler', 'eingänge', 'ausgänge', 'optokoppler', 'taster', 'sensor', 'sensoren', 'heizung', 'streifen',
  'schraubklemme', 'hutschiene', 'mikrocontroller', 'controller', 'schrittmotor', 'verstärker', 'vorverstärker', 'signal',
  'signale', 'überspannungsschutz', 'verpolschutz', 'sicherung', 'endschalter', 'modbus', 'transceiver', 'spannungsmessung',
  'drehzahl', 'impulse', 'oszillator', 'generator', 'antenne', 'status', 'anzeige', 'lastausgang', 'lastausgänge', 'wlan', 'leds', 'akku',
  'eingang', 'ausgang', 'eingängen', 'ausgängen', 'tastern', 'relaisausgänge', 'sensoreingang'
]
/** Wörter, die einem Stichwort ähneln, aber selbst richtig sind – nie „korrigieren". */
const KEEP = new Set(['eingangs', 'ausgangs', 'eingangsspannung', 'laden', 'lader', 'lagen', 'lager', 'leiter', 'lasten', 'taste', 'tasten', 'messer', 'sicher', 'motto', 'motive', 'motiv',
  'sender', 'senden', 'signalen', 'spannend', 'pumps', 'motors', 'sensors', 'relays', 'antennen', 'generatoren', 'statut', 'statuen', 'anzeigen', 'zählen', 'zahlen', 'zahlung'])
const fold = (s: string) => s.replace(/ä/g, 'a').replace(/ö/g, 'o').replace(/ü/g, 'u').replace(/ß/g, 'ss')
/** Damerau-Levenshtein (Vertauschen zweier Nachbarn zählt 1), abgebrochen über max. */
function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)])
  for (let j = 1; j <= b.length; j++) d[0][j] = j
  for (let i = 1; i <= a.length; i++) {
    let row = Infinity
    for (let j = 1; j <= b.length; j++) {
      const c = a[i - 1] === b[j - 1] ? 0 : 1
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + c)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1)
      row = Math.min(row, d[i][j])
    }
    if (row > max) return max + 1
  }
  return d[a.length][b.length]
}
const VOCAB_FOLD = VOCAB.map(w => ({ w, f: fold(w) }))
/**
 * Zieht Tippfehler in Fachwörtern auf das nächste Stichwort: gleicher Anfangsbuchstabe, ab 5 Zeichen ein Fehler, ab 9 Zeichen
 * zwei; vierstellige Wörter nur bei vertauschten Buchstaben („wlna"). Umlaute ohne Punkte („Zahler") zählen nicht als Fehler.
 * Nur eindeutige Treffer – liegen zwei Stichwörter gleich nah, bleibt das Wort, wie es ist. Korrigierte Wörter kommen klein zurück.
 */
export function fixTypos(text: string): { text: string; fixed: [string, string][] } {
  const fixed: [string, string][] = []
  // Groß-/Kleinschreibung bleibt, wo nichts korrigiert wird („CAN" muss groß bleiben); Korrekturen kommen klein zurück
  const out = text.replace(/[A-Za-zÄÖÜäöüß]{4,}/g, orig => {
    const tok = orig.toLowerCase()
    if (KEEP.has(tok) || VOCAB.includes(tok)) return orig
    const tf = fold(tok)
    const max = tok.length >= 9 ? 2 : tok.length >= 5 ? 1 : 1
    let best = max + 1, hit = '', tie = false
    for (const { w, f } of VOCAB_FOLD) {
      if (f[0] !== tf[0]) continue
      if (tok.length === 4 && (w.length !== 4 || [...tf].sort().join('') !== [...f].sort().join(''))) continue
      const dist = tf === f ? 0 : editDistance(tf, f, max)
      if (dist < best) { best = dist; hit = w; tie = false } else if (dist === best && w !== hit) tie = true
    }
    if (!hit || best > max || tie || hit === tok) return orig
    fixed.push([orig, hit])
    return hit
  })
  return { text: out, fixed }
}

// ---------- Stichwort-Parser ----------

const WORDS: Record<string, number> = { ein: 1, eine: 1, einen: 1, einem: 1, einer: 1, zwei: 2, zwo: 2, zwa: 2, drei: 3, vier: 4, fünf: 5, sechs: 6, sieben: 7, acht: 8, neun: 9, zehn: 10, elf: 11, zwölf: 12, dutzend: 12, fünfzehn: 15, sechzehn: 16, zwanzig: 20, dreißig: 30, vierzig: 40, fünfzig: 50, hundert: 100, tausend: 1000, one: 1, a: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, ten: 10, twelve: 12, dozen: 12, single: 1, dual: 2 }
/** Zahl oder Zahlwort – das Zahlwort muss für sich stehen („acht Relais", „Vierkanal"), nicht am Anfang eines anderen Worts („Achtung", „Eingang"). */
const NUM = `(\\d+(?!\\d)|(?:${Object.keys(WORDS).join('|')})(?=[^a-zäöüß]|$|-?kanal|-?fach|er[\\s-]))`
const toNum = (s: string) => /^\d+$/.test(s) ? parseInt(s, 10) : WORDS[s.toLowerCase()] ?? NaN
/** Höchstzahlen je Art – wie bei applyAnswer; was darüber liegt, ist eher eine verlesene Zahl als ein Wunsch. */
export const COUNT_MAX = 16
/** So weit werden Anzahlen gelesen: Was über COUNT_MAX liegt, meldet der Parser als „zu viele", statt es still zu kürzen oder als 1 zu lesen. */
const COUNT_READ = 9999
/** Dreistellige und größere Zahlen hinter einer Typbezeichnung („WS 2812 LEDs", „Nr. 140 Relais") sind keine Anzahl */
const TYPE_BEFORE = /(?:^|[^a-zäöüß])(?:ws|sk|apa|bm[ep]|ir[fl]z?|ao|bss|ne|lm|tl|din|iso|en|iec|typ|type|artikel|art|nr|modell|serie|seit|jahr|baujahr)[\s.:-]*$/
/** Eine Zahl mit Einheit dahinter ist eine Größe, keine Anzahl („12 V Motor", „24V Relais", „2 A Last", „1,5 A"). */
const NOT_UNIT = `(?![.,]\\d)(?!\\s*-?\\s*(?:v|volt|a|ma|mah|ah|amp\\w*|w|watt|mw|kw|mm|cm|m|hz|khz|mhz|ghz|°c?|%|nm|rpm|u/min|ω|ohm|k|kv|mv|va|kva|db|dbm|lm|bar|kg|g|s|ms|µs|us|sek\\w*|sec\\w*|min|minuten?|minutes?|h|std|stunden?|hours?|tage?n?|days?|wochen?|weeks?|[kmg]?b|[kmg]?bit\\w*|baud|[pnµu]f|zoll|inch|lagen|lagig\\w*|layers?)(?![a-zäöüß]))`
/** Zwischen Zahl und Stichwort darf eine Spannung stehen („zwei 24-V-Relais", „2 x 6 V Motoren"). */
const VOLT_ADJ = `(?:\\d+(?:[.,]\\d+)?\\s*-?\\s*v(?:olt)?(?![a-zäöüß])[\\s-]*)?`
/** Ein Wort dazwischen („2 rote LEDs", „4 Stück Relais") – aber keins, das zu etwas anderem gehört („2 und Relais", „2 Motoren LEDs"). */
const ONE_WORD = `(?:(?!(?:und|oder|mit|für|bis|von|vom|an|am|auf|aus|im|in|bei|nach|per|via|über|unter|zum|zur|and|or|with|for|at|by|on|platinen|boards|motoren|relais|leds|taster|phasen|phasig\\w*|polig\\w*)[\\s-])[a-zäöüß]+[\\s-]+)?`
interface CountHit { n: number; word: boolean; at: number; end: number; key: string }
/** Alle Anzahlen vor einem Stichwort („2 Relais", „zwei DC-Motoren", „3 status LEDs", „4-Kanal-Relais"). */
function countAll(t: string, key: string): CountHit[] {
  const re = new RegExp(`(?:^|[^\\w.,])${NUM}${NOT_UNIT}\\s*(?:x\\s*|-?kanal-?\\s*|-?fach-?\\s*|er[\\s-]+)?(?:st(?:ü|ue)ck\\s+|stk\\.?\\s+)?${VOLT_ADJ}${ONE_WORD}(?:dc-?|status-?)?(${key})`, 'gi')
  const out: CountHit[] = []
  for (const m of t.matchAll(re)) {
    // „je 5 A LED-Streifen": das „a" ist Ampere, nicht das englische „a"
    if (m[1] === 'a' && /\d\s*-?\s*$/.test(t.slice(0, m.index! + 1))) continue
    const n = toNum(m[1])
    // „8520 Motoren", „716er Motoren": Baugrößen kleiner Bürstenmotoren
    if (n > 99 && (TYPE_BEFORE.test(t.slice(Math.max(0, m.index! - 12), m.index! + 1)) || /motor|antrieb/.test(m[2]) && (n > 999 || n >= 600 && n < 800))) continue
    if (n > 0 && n <= COUNT_READ) out.push({ n, word: !/^\d+$/.test(m[1]), at: m.index! + (m[0].startsWith(m[1]) ? 0 : 1), end: m.index! + m[0].length, key: m[2] })
  }
  return out
}
/** Erste Anzahl vor einem Stichwort. */
function countBefore(t: string, key: string, how?: { word: boolean }): number | undefined {
  const h = countAll(t, key)[0]
  if (h && how) how.word = h.word
  return h?.n
}
/** Verbindet den nächsten gezählten Posten additiv („2 Relais und 3 Ventile", „1 Lüfter, 1 Pumpe") – „für", „mit" und Ähnliches nicht. */
const ADD_LINK = /(?:(?:^|[\s,;+&])(?:und|sowie|and|plus|dazu|außerdem)|[,;+&])\s*(?:(?:noch|auch|je|zusätzlich|dazu|außerdem)\s+)*$/
/** „die 4 Relais", „alle 4 Relais": eine Nennung, die sich auf schon Gezähltes bezieht. */
const REF_BEFORE = /(?:^|[^a-zäöüß])(?:die|den|der|diese[nr]?|alle|allen|beide|the|these|all)\s+$/
/** Summe gezählter Posten einer Art („2 DC-Motoren und 1 Getriebemotor" = 3); Rückbezüge („die 2 Motoren") zählen nicht doppelt. */
function countSum(t: string, key: string): number | undefined {
  const h = countAll(t, key), own = h.filter((x, i) => i === 0 || (!REF_BEFORE.test(t.slice(Math.max(0, x.at - 12), x.at)) && ADD_LINK.test(t.slice(h[i - 1].end, x.at).replace(/^[a-zäöüß]*/, ''))))
  return own.length ? own.reduce((k, x) => k + x.n, 0) : undefined
}
/** Unbestimmte Mehrzahl: „mehrere Relais", „ein paar LEDs" (in tc schon „paar") */
const SOME = '(?:paar|viele|verschiedene|diverse|many|some|multiple)\\s+(?:[a-zäöüß-]+\\s+)?'

/** Schreibweisen von Größen vereinheitlichen, bevor gelesen wird: „3V3" = 3,3 V, „24VDC" = 24 V DC, „1.500 mA" = 1500 mA, „zwölf Volt" = 12 Volt. */
const plainUnits = (s: string): string => unitDigits(s)
  .replace(/(?<![\w.,])(\d{1,2})v(\d{1,2})(?!\w)/gi, '$1,$2 V')
  .replace(/(\d)\s*-?\s*v\s?(dc|ac)(?![a-zäöüß])/gi, '$1 V $2')
  .replace(/(?<![\d.,])(\d{1,3})\.(\d{3})(?=\s*(?:mah?|stück|stk|pcs|pieces|exemplare|platinen|boards|relais|taster|leds?|motoren|ventile|(?:ein|aus)gänge)(?![a-zäöüß]))/gi, '$1$2')
  .replace(/(?<![\wäöüß])(?:zwischen|between)\s+(\d+(?:[.,]\d+)?)\s*(?:v|volt)?\s+(?:und|and)\s+(?=\d+(?:[.,]\d+)?\s*-?\s*v)/gi, '$1 - ')

/** Der Text beschreibt einen Spannungsregler bzw. eine reine Versorgungsplatine („5-V-Regler", „Step-down", „DC/DC"). */
const REGULATOR_RE = /spannungsregler|festspannungsregler|längsregler|schaltregler|linearregler|\d\s*-?\s*v(?:olt)?[\s-]*regler|step-?down|abwärtswandler|abwärtsregler|spannungswandler|dc[-/]dc|versorgungsplatine|stromversorgungsplatine|netzteilplatine/
/** Reglerwort unmittelbar vor einer Spannung („Spannungsregler 5 V", „Step-down-Regler für 5 V", „DC/DC-Wandler auf 5 V") – nur Spannungsregler, kein „Drehzahlregler". */
const REG_BEFORE = /(?:(?<![a-zäöüß-])regler|(?:spannungs|festspannungs|fest|längs|schalt|linear|abwärts|step-?down-?)regler|step-?down(?:-?(?:wandler|converter|modul))?|abwärtswandler|spannungswandler|dc[-/]dc(?:-?(?:wandler|converter|modul))?|\bldo|\bbuck(?:-?(?:wandler|converter|regler))?|voltage\s+regulator|(?<![a-z-])regulator)s?[\s:,(-]*(?:(?:mit|für|auf|with|for|to)\s+)?(?:(?:einer|einem|eine|den|die|an?)\s+)?(?:ausgangsspannung\s+(?:von\s+)?|output\s+(?:of\s+)?)?$/
/** „12 V 2 A Netzteil aus 24 V": die Spannung davor ist der Ausgang, die dahinter der Eingang */
const PSU_FROM = '\\s*-?\\s*(?:(?:mit\\s+)?\\d+(?:[.,]\\d+)?\\s*-?\\s*m?a(?:mp\\w*)?\\s+)?(?:netzteil|versorgung|stromversorgung|spannungsversorgung|wandler)\\s+(?:aus|von|an)\\s+(?:(?:den|einem|einer)\\s+)?\\d+(?:[.,]\\d+)?\\s*-?\\s*v(?:olt)?(?![a-zäöüß])(?!\\s*(?:bis|-|–))'
/** Allein stehendes Reglerwort kurz vor „auf N V" („Regler auf 5 V", „heruntergeregelt auf 5 V") – ohne dass der Text eine Versorgungsplatine beschreibt. */
const REG_NEAR = /(?<![a-zäöüß-])(?:regler|geregelt\w*|regeln|(?:he)?runter\w*|herab\w*|reduzier\w*|wandler|gewandelt|wandeln)\s+(?:[\wäöüß-]+\s+){0,2}auf\s+$/
/** Quelle direkt hinter der Spannung („Regler mit 12 V Netzteil"): dann ist sie der Eingang, nicht der Reglerausgang. */
const SOURCE_AFTER = /^[\s-]*(?:netzteil|steckernetzteil|versorg\w*|akku|batterie|battery|supply|bordnetz|hutschiene|eingang|input)/
/** So weit darf das Motor-Stichwort von einer Spannung entfernt sein, damit sie als Motorspannung gilt (Zeichen). */
const MOTOR_NEAR = 40
/** Ergänzungen, die Steuersignale brauchen – mit ihnen ist eine Platine keine reine Versorgungsplatine. */
const MCU_EXTRAS: Extra[] = ['vsense', 'button', 'signal', 'inputs', 'preamp', 'sma', 'env', 'imu', 'oled', 'sd', 'pixel', 'isense', 'rfid', ...IO_IDS]
const POWER_CUE = /netzteil|versorgung|versorgt|speisung|eingang|supply|input|powered|power|akku|batterie|battery|hutschiene|bordnetz|dc[- ]?buchse|stecker/gi
/** Meint die Zahl den Dauer- oder den Anlaufstrom? Das Wort direkt dahinter zählt vor dem davor, beides nur im selben Satzteil. */
export function motorAmpKind(pre: string, post: string): 'motorRun' | 'motorPeak' | undefined {
  const RUN = /dauer\w*|nenn\w*|laufstrom|betriebsstrom|\brated\b|continuous|im betrieb|normalbetrieb|laufend/, PEAK = /anl[aä]uf\w*|anfahr\w*|einschalt\w*|blockier\w*|spitz\w*|\bpeak\b|\bstall\b|kurz(?:zeitig)?\b/
  const of = (s: string) => { const a = RUN.exec(s)?.index ?? -1, b = PEAK.exec(s)?.index ?? -1; return a < 0 && b < 0 ? undefined : b < 0 || a >= 0 && a < b ? 'motorRun' as const : 'motorPeak' as const }
  const back = pre.toLowerCase().split(/[,;.()]\s|\d\s*m?a\b|\bund\b/).pop()!
  return of(post.toLowerCase().split(/[,;.()]|\d|\bund\b/)[0]) ?? of(back)
}
const MOTOR_CUE = /[a-zäöüß-]*motor\w*/gi
/** Netzmotoren hängen am Schütz, nie am Motortreiber der Platine – weder zählen noch eine Spannung an sie binden. */
const AC_MOTOR = /(?:(?:drehstrom|wechselstrom|asynchron|kondensator|netz)-?|(?:3|drei)[- ]?phasen[- ]?)motor\w*/g
const BATTERY_RE = /akku|batterie|battery|li-?ion|li-?po|lipo|lifepo|18650|(?<!wäge|waage|mess|last|kraft|druck|gewichts|licht|foto|photo|solar)zelle\b|(?<!(?:load|solar|photo)[- ]?)cell\b|\bagm\b/i
/** Abstand eines Stichworts zur Fundstelle [a, b) in Zeichen (−1 = kommt nicht vor). */
function nearest(t: string, re: RegExp, a: number, b: number): number {
  let best = -1
  for (const m of t.matchAll(re)) {
    const s = m.index!, e = s + m[0].length
    const d = e <= a ? a - e : s >= b ? s - b : 0
    if (best < 0 || d < best) best = d
  }
  return best
}

/** Zahlwörter ab zwei – nach „ohne WLAN" beginnt damit etwas Neues („ohne WLAN 4 Relais"). */
const MANY = `\\d+|${Object.keys(WORDS).filter(w => WORDS[w] > 1).join('|')}`
/** Hinter „nicht" steht das Ende einer Verneinung davor („WLAN ist nicht nötig 4 Relais") oder gar keine („nicht nur WLAN"). */
const NOT_NEG = '(?!\\s+(?:nur|bloß|allein|only|just|mehr\\s+als|weniger\\s+als|more\\s+than|less\\s+than|zuletzt|nötig|notwendig|gebraucht|erforderlich|benötigt|gewünscht|needed|required)(?![\\wäöüß]))'
/** Verneinung vor oder nach einer Fundstelle: „kein CAN", „ohne Status-LED", „RS485 statt CAN", „WLAN brauche ich nicht", „no WiFi needed". Gruppe 1 = Wörter dazwischen. */
const NEG_BEFORE = new RegExp(`^(?:.*[^\\wäöüß])?(?:kein\\w*|ohne|no|without|(?:nicht|not)${NOT_NEG}|weder)\\s+((?:[\\wäöüß-]+\\s+){0,2})[\\wäöüß-]*$`)
/** „RS485 statt CAN": verworfen ist nur, was unmittelbar folgt – in „statt Relais Motoren" sind die Motoren der Ersatz. */
const INSTEAD_BEFORE = /(?:^|[^\wäöüß])(?:(?:an)?statt|anstelle(?:\s+von)?|instead\s+of)\s+(?:(?:der|des|dem|den|die|das|eine[smrn]?|ein|the|an?|\d+)\s+)?[\wäöüß]*-?$/
/** Hier endet die Verneinung: „ohne Akku mit 230 V", „kein CAN mit RS485" (aber „kein Betrieb mit 230 V", „nicht mit WLAN" bleibt verneint), „ohne WLAN 4 Relais". */
const NEG_ENDS = new RegExp(`^(?!(?:betrieb|versorgung|speisung|einspeisung|verbindung|anschluss|kontakt|kopplung|kommunikation|steuerung|netz|connection|operation|contact)\\w*\\s)(?!\\d)[\\wäöüß-]+\\s+(?:mit|with|plus|inklusive|inkl)\\s|^(?!(?:mit|für|an|am|auf|über|unter|zu|als|von|with|for|at|to|on|\\d+)\\s)[\\wäöüß-]+\\s+(?:${MANY})\\s+$`)
const NEG_AFTER = /^([^.,;!?]{0,25}?)(?:nicht\s+(?:nötig|notwendig|gebraucht|erforderlich|benötigt|gewünscht)|brauch\w*\s+(?:ich\s+|es\s+|wir\s+)?(?:\w+\s+)?nicht|not\s+(?:needed|required)|unnötig|überflüssig|entfällt|entfallen)/
/** Gegensatz im Satz („kein ESP32 sondern ESP8266", „nicht Minus, lieber Plus"): Eine Verneinung davor gilt dahinter nicht mehr. */
const CONTRAST = /^.*(?:\bsondern|\blieber|\bstattdessen|\bdafür|\baber|\bjedoch|\bnimm|\bbut|\binstead(?!\s+of)|\brather|(?<!nicht\s)\bnur|(?<!not\s)\bonly)\b/
/** Ist die Fundstelle ab a durch ein Wort davor verneint? Gemeinsame Regel für alle Stichwörter. */
function negBefore(t: string, a: number): boolean {
  const pre = t.slice(Math.max(0, a - 40), a).replace(/\n/g, ' ').replace(CONTRAST, ''), m = NEG_BEFORE.exec(pre)
  return !!m && !NEG_ENDS.test(m[1]) || INSTEAD_BEFORE.test(pre)
}
/** Ist die Fundstelle [a, b) dahinter verneint („WLAN brauche ich nicht")? In „4 Relais und WLAN ist nicht nötig" gilt das nur dem Letzten. */
function negAfter(t: string, a: number, b: number): boolean {
  const m = NEG_AFTER.exec(t.slice(b, b + 50))
  return !!m && !(/\s(?:und|and)\s/.test(m[1]) && (/\s(?:ist|is)\s/.test(m[1]) || new RegExp(`(?:^|[^\\wäöüß])(?:${MANY})\\s+$`).test(t.slice(Math.max(0, a - 12), a))))
}
/** Verworfene Zahl: „nicht 12 V, sondern 24 V", „24 V statt 12 V". Nur unmittelbar davor – „ohne Akku 12 V Netzteil" nennt den Eingang. */
const NEG_NUM = /(?:^|[^\wäöüß])(?:nicht|kein\w*|statt|anstatt|anstelle\s+von|not|instead\s+of)\s+(?:(?:mit|für|an|aus|von|with|for|from|at)\s+)?$/
/** Kommt das Stichwort mindestens einmal unverneint vor? */
function present(t: string, src: string): boolean {
  for (const m of t.matchAll(new RegExp(src, 'g'))) {
    const a = m.index!
    if (!negBefore(t, a) && !negAfter(t, a, a + m[0].length)) return true
  }
  return false
}
/** Satzteil um die Fundstelle [a, b): bis zum Komma, Satzende oder „und" – so weit gehört eine Zahl zu ihrem Stichwort. */
function clauseOf(t: string, a: number, b: number): [number, number] {
  let s = 0, e = t.length
  for (const m of t.matchAll(/[,;.](?=\s|$)|[()\n]|\s(?:und|sowie|and|plus)(?=\s)/g)) {
    const x = m.index!, y = x + m[0].length
    if (y <= a) s = y; else if (x >= b) { e = x; break }
  }
  return [s, e]
}
/** Text wörtlich als Muster (Sonderzeichen entschärft). */
const escRe = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** Kommt das Stichwort vor, aber nur verneint? */
const negated = (t: string, src: string) => new RegExp(src).test(t) && !present(t, src)
/** Betriebs-LED (Ergänzung pwrled) – zählt nicht als Status-LED. */
const PWRLED_RE = /(?:power|betriebs)[- ]?leds?\b|betriebsanzeige\w*|einschaltanzeige\w*|power\s+indicator\w*/g
/** Analoge Signale: „analoge Eingänge", „ADC-Eingänge", „0–10 V", „4–20 mA" (kein Baustein dafür im Baukasten). */
const ANALOG_KEY = 'analog\\w*[\\s-]*(?:(?:ein|aus)?gäng\\w*|(?:ein|aus)?gang\\w*|inputs?|outputs?|signal\\w*)|\\badc[\\s-]*(?:eingäng\\w*|eingang\\w*|inputs?|kanäle|kanal\\w*)|(?<![\\d.,])0\\s*-\\s*(?:5|10)\\s*-?\\s*v(?:olt)?(?![a-zäöüß])|(?<![\\d.,])[04]\\s*-\\s*20\\s*-?\\s*ma(?![a-zäöüß])'
/** Analoge Eingänge samt Bezugswort aus dem Text nehmen, bevor Optokoppler-Eingänge gezählt werden („2 Eingänge 0-10 V"). */
const ANALOG_IN = /(?:eingäng\w*|eingang\w*|inputs?)\s*(?:für\s+|mit\s+|von\s+)?(?:(?<![\d.,])0\s*-\s*(?:5|10)\s*-?\s*v(?:olt)?(?![a-zäöüß])|(?<![\d.,])[04]\s*-\s*20\s*-?\s*ma(?![a-zäöüß])|analog\w*)|(?:(?<![\d.,])0\s*-\s*(?:5|10)\s*-?\s*v(?:olt)?|(?<![\d.,])[04]\s*-\s*20\s*-?\s*ma)[\s-]*(?:eingäng\w*|eingang\w*|inputs?|signal\w*)|analog\w*[\s-]*(?:(?:ein)?gäng\w*|(?:ein)?gang\w*|inputs?)|\badc[\s-]*(?:eingäng\w*|eingang\w*|inputs?)/g
/**
 * Genau die Signalbereiche von ANALOG_KEY („0-5 V", „0-10 V", „0-20 mA", „4-20 mA") sind keine Versorgung und kein Laststrom –
 * „Labornetzteil 0-24 V" oder „je 4-5 A" schon.
 */
const inSignalRange = (t: string, a: number, from: RegExp = /(?:^|[^\d.,])0\s*-\s*$/) => from.test(t.slice(Math.max(0, a - 6), a))
/** Pufferbatterie einer Uhr (Knopfzelle, CR2032) – keine Versorgung der Platine; wird vor dem Lesen gleich lang ausgeblendet. */
const BACKUP_CELL = /(?:puffer|backup|stütz|rtc|uhren|bios)[- ]?(?:batterie|akku|zelle)\w*|knopfzell\w*|\bcr\s?(?:1220|1225|1632|2016|2025|2032|2450)\b|\blir\s?2032\b|coin[- ]?cells?\b|backup[- ]batter(?:y|ies)\b|(?:batterie|akku|zelle|battery|cell)\s+(?:für|for)\s+(?:die\s+|den\s+|das\s+|the\s+)?(?:uhr|rtc|echtzeituhr|uhrzeit|clock|real-?time[- ]?clock)\w*/g
/** Frequenzen, die nichts zu messen sind: Prozessor- und Bustakt, PWM, Schalt-, Abtast- und Funkfrequenz, Frequenzumrichter. */
const NOT_MEASURED_FREQ = /(?:cpu|prozessor|kern|core|system|bus|spi|i2c|i²c|uart|pwm|schalt|abtast|sample|sampling|wlan|wifi|wi-fi|funk|träger|quarz)[- ]?(?:takt|frequenz)\w*|takt(?:frequenz|rate)\w*|frequenzumrichter\w*|(?:clock|cpu|core|pwm|switching|sampling|carrier)[- ]frequenc\w*/g
/** „LNA", „HF-Verstärker", „rauscharmer Verstärker" – bei HF ein Hinweis, nicht der einfache Vorverstärker (MMBT3904, bis einige MHz). */
const LNA_WORDS = /\blna\b(?:[- ]?(?:verstärker|amplifier)\w*)?|low[- ]noise(?:[- ]?amplifier\w*)?|rauscharm\w*\s+verstärk\w*|(?:\bhf|\brf)[- ]?(?:verstärker|amplifier)\w*/g
/**
 * Spricht der Text von HF – Antenne, HF/RF, oder eine Frequenz über 10 MHz (ohne Prozessortakt)? Ein „Empfänger" ist HF nur
 * ohne Frequenzangabe oder mit einer über 10 MHz – „Ultraschall-Empfänger 40 kHz" schafft der einfache Vorverstärker.
 */
function hfContext(t: string): boolean {
  // „ESP32 mit 240 MHz" ist der Prozessortakt – „ESP32, 50 MHz" (Komma) dagegen eine Angabe für sich
  const s = t.replace(NOT_MEASURED_FREQ, ' ').replace(/(?:esp-?32(?:-[a-z0-9]+)?|controller|mcu)\s*(?:mit|@|bei|auf|\()?\s*\d+(?:[.,]\d+)?\s*-?\s*mhz/g, ' ')
  if (/\bhf\b|\brf\b|antenne|antenna|\bsdr\b|\buhf\b|\bvhf\b/.test(s)) return true
  const scale: Record<string, number> = { ghz: 1000, mhz: 1, khz: 1e-3, hz: 1e-6 }
  const mhz = [...s.matchAll(/(\d+(?:[.,]\d+)?)\s*-?\s*(ghz|mhz|khz|hz)\b/g)].map(m => num(m[1]) * scale[m[2]])
  if (mhz.some(f => f > 10)) return true
  return !mhz.length && /(?<!(?:\bir|infrarot|ultraschall|ultrasonic|schall|audio|ton)[- ]?)empfänger|(?<!(?:\bir|infrared|ultrasonic|audio)[- ]?)receiver/.test(s)
}
/**
 * Fertige Controller-Platinen (als Zielgerät ausblendbar, siehe HOST_BOARD); welche Controller der Entwurf erkennt und
 * baut, steht im Katalog (controllers.ts). Ein Raspberry Pi (ohne „Pico") ist ein Einplatinenrechner, kein
 * Mikrocontroller – er hat einen eigenen Satz.
 */
const MCU_BOARD = '\\barduino[- ](?:uno|nano|mega|micro|leonardo|due|pro[- ]?mini)\\b|raspberry[- ]?pi[- ]?pico\\w*|\\bpi[- ]pico\\b|\\bteensy\\b'
const RASPI = '(?<!\\brp2\\d{3}[^.;,]{0,12})raspberry[- ]?pi(?![- ]?pico)(?![\\s-]*\\(?\\s*rp[- ]?2\\d)\\w*|\\braspi\\b|\\brpi\\b'
/**
 * Fertige Geräte als Ziel oder Verbraucher („5 V für den Raspberry Pi", „Shield für Arduino Uno", „am Raspberry Pi"): Dann
 * soll kein anderer Controller AUF die Platine – die Nennung wird für „fehlt im Baukasten" und für die Frage nach dem
 * Mikrocontroller gleich lang ausgeblendet. Einzelne Bausteine (STM32, ATmega …) sind nie ein Zielgerät.
 */
const HOST_BOARD = new RegExp(`${MCU_BOARD}|${RASPI}|\\barduino\\w*`, 'g')
const TARGET_BEFORE = /(?:\bfür|\bfor|\ban|\bam|\bzum|\bvom|\bto|\beines|\bdes|\bof)\s+(?:(?:den|einen|einem|das|ein|dem|the|an?|meinen|meinem|mein|my)\s+)?$/
const noTarget = (t: string): string => t.replace(HOST_BOARD, (m, at: number) => TARGET_BEFORE.test(t.slice(Math.max(0, at - 24), at)) ? ' '.repeat(m.length) : m)
/** Kennung des Controllers, den der (klein geschriebene) Text unverneint und nicht als Zielgerät nennt – sonst undefined. */
function namedController(t: string): string | undefined {
  const th = noTarget(t)
  return findController(th, re => present(th, re))?.id
}
/** Nennt der Text ausdrücklich einen Controller aus dem Katalog („ESP8266", „STM32", „ESP32-S3")? Dann dessen Kennung. */
export const controllerInText = (text: string): string | undefined => namedController(text.toLowerCase())
/** WLAN in allen Schreibweisen („W-LAN", „Wireless LAN", „WiFi") – „LAN" darin ist kein Ethernet. */
/** Funk nach IEEE 802.15.4. „Thread" allein ist auch ein Gewinde, „matter" auch eine Oberfläche: nur in eindeutiger Umgebung */
const RADIO = '(?:wlan|w-lan|wi-?fi|bluetooth(?:[- ]le)?|\\bble\\b|zigbee|\\bmatter\\b)', AND = '(?:\\s*[,/+&]\\s*|\\s+(?:und|oder|sowie|and|or)\\s+)(?:(?:mit|auch|über|per|via|with)\\s+)?'
/** Was auf „Thread" folgen darf, wenn das Funknetz gemeint ist: „Thread auf Kern 1", „Thread liest", „Thread M3" sind Programm oder Gewinde */
const THREAD = '\\bthread\\b(?=\\s*(?:$|[.;:!?)/+&]|,(?!\\s*(?:der|die|das|welcher|which|that)\\b)|(?:und|oder|sowie|and|or)\\b|(?:mit|with)\\s(?!\\w*\\s*(?:prio|queue|mutex|stack|semaph|delay))))'
/** Nur direkt neben einem anderen Funkwort („Thread und WLAN", „Matter over Thread") oder mit Verhältniswort hinter Smart Home. Ein „M3 Thread" oder „separater Thread" irgendwo im Satz zählt nicht */
const THREAD_NEAR = `\\bmatter\\s+(?:over|über|via|per|mit|with)\\s+thread\\b|(?<=${RADIO}${AND})${THREAD}|(?<=^|[,;.:(]\\s*|\\b(?:mit|und|oder|über|via|per|with|and|or|over)\\s+)(?<!gehäuse\\w*\\s+(?:mit|with)\\s+)\\bthread(?=${AND}${RADIO})|(?<=(?:smart[- ]?home|home[- ]?assistant|homekit)[^.,;]{0,40}\\s(?:mit|über|via|per|und|with|and|over)\\s+)${THREAD}`
const MESH = 'zigbee(?![- ]?(?:modul|stick|dongle))|802\\.15\\.4|\\bopenthread\\b|\\bthread[- ]?(?:netz|funk|protokoll|border|gerät|sensor|schalter|knoten|lampe|leuchte)|(?<!gehäuse )(?:über|per|mit|via|over) thread\\b(?= ?(?:,|\\.|$|und (?:zigbee|matter)))|' + THREAD_NEAR
const MATTER = '\\bmatter[- ](?:fähig|kompatib|gerät|standard|protokoll|schalter|sensor|steckdose|lampe|leuchte|smart|thread|over)|(?:über|per|mit|für) matter\\b(?= ?(?:,|\\.|$|und|an|in|bei))'
const WLAN = 'wlan|w-lan|wi-?fi|wireless[- ]?lan'
/** Netzspannung als Zahl – auch alte und fremde Netze (220/380 V, 110–120 V) und Kontaktangaben (250 V). */
const MAINS_V = '(?<![\\d.,])(?:230|400|110|115|120|220|240|250|380|415|690)\\s*-?\\s*v(?:olt)?\\b(?!\\s*dc)'
/** Was der Baukasten noch nicht hat: Stichwort → Satz für den Nutzer. */
const MISSING: [string, string][] = [
  ['(?:einstell|regel|verstell)bare[rnms]?\\s+(?:ausgangs-?)?spannung\\w*|variable[rnms]?\\s+(?:ausgangs-?)?spannung\\w*|(?:ausgangs)?spannung\\w*\\s+(?:ist\\s+|soll\\s+|frei\\s+)?(?:einstell|regel|verstell)bar|labornetzteil\\s*(?:platine|modul|selbst|bauen)', 'Einstellbare Ausgangsspannung: Die Regler im Baukasten liefern fest 3,3 V oder 5 V.'],
  [MAINS_V + '|netzspannung|stromnetz|lichtnetz|steckdose|schuko|\\bmains\\b|\\bac[- ]netz|drehstrom|kraftstrom|starkstrom', 'Netzspannung (230/400 V): Netzteilmodul, Relais/Schütz-Ansteuerung, Netzklemmen und Kriech-/Luftstrecken fehlen im Baukasten noch – die Netzseite kann der Entwurf so nicht bauen.'],
  ['\\bbldc\\b|brushless|bürstenlos|\\besc\\b|(?:3|drei)[- ]?phasen(?![^.;]{0,60}(?:schütz|schuetz|drehstrom|400\\s*v))', 'Bürstenlose Motoren (BLDC/ESC): Ein Drei-Phasen-Treiber fehlt im Baukasten noch.'],
  // „Verstärker" allein ist kein Audio (einen Vorverstärker für Messsignale gibt es) – nur mit Lautsprecher, Audio, Endstufe
  ['lautsprecher|\\bspeakers?\\b|\\baudio\\w*|class[- ]?d\\b|endstufe|(?:nf|audio|kopfhörer|musik|lautsprecher|hifi)[- ]?verstärker|(?:verstärker|amplifier)\\s+(?:für|for)\\s+(?:musik|music|lautsprecher|boxen|kopfhörer)|\\bboxen\\b', 'Audio: Ein Verstärker für Lautsprecher fehlt im Baukasten noch.'],
  ['kamera(?!-?\\s?(?:slider|schlitten|schiene|dolly|stativ|halter|arm|wagen|kran|fahrt))|\\bcamera\\b', 'Kamera: Ein Kameraanschluss fehlt im Baukasten noch.'],
  ['\\bdisplay\\b|7-?segment\\w*|siebensegment\\w*|\\blcd\\b|\\btft\\b|bildschirm|touchscreen', 'Display: Dieser Displayanschluss fehlt im Baukasten noch – es gibt den Anschluss für ein OLED 0,96 Zoll mit I²C.'],
  // Analogeingänge gibt es (io.ts, ana_in); Ausgänge und Stromschleifen nicht
  ['analog\\w*[\\s-]*(?:ausg[aä]ng\\w*|outputs?)|(?<![\\d.,])[04]\\s*-\\s*20\\s*-?\\s*ma(?![a-zäöüß])|0\\s*-\\s*10\\s*-?\\s*v[\\s-]*ausg[aä]ng\\w*', 'Analoge Ausgänge und Stromschleifen (0–10 V aus, 4–20 mA): Wandler, Bürde und Schutz dafür fehlen im Baukasten noch.'],
  // Häufige Wünsche, für die es keinen Baustein gibt: nennen und anhalten, statt sie still wegzulassen. Bewusst eine feste
  // Liste mit Wortgrenzen (kein Raten aus beliebigen Hauptwörtern); verneint („ohne SD-Karte") schlägt nichts an.
  ['\\bethernet\\b|(?<!\\bw-)(?<!wireless[ -])\\blan\\b|\\brj-?45\\b|\\bpoe\\b|netzwerkbuchse\\w*|netzwerkkabel\\w*|\\bw5500\\b|\\blan8720\\w*', 'Ethernet/LAN: PHY und RJ45-Buchse fehlen im Baukasten noch – ins Netz geht es nur über WLAN.'],
  ['solar\\w*|photovolta\\w*|\\bpv[- ]?modul\\w*|\\bmppt\\b', 'Solar: Ein Solarladeregler fehlt im Baukasten noch – die Zelle wird nur aus 5 V (USB) geladen.'],
  ['\\be-?paper\\b|\\be-?ink\\b', 'E-Paper: Ein Anschluss für ein E-Paper-Display (SPI) fehlt im Baukasten noch.'],
  // Aufsteckplatinen: Der Rechner darunter ist nur das Zielgerät – was fehlt, sind seine Steckleisten
  ['\\bshields?\\b|aufsteckplatine\\w*|aufsteckboard\\w*|\\bp?hat\\s+(?:für|for)\\s+(?:(?:den|einen|the|a)\\s+)?(?:raspberry|raspi\\b|rpi\\b|pi\\b)', 'Aufsteckplatine (Shield, HAT): Die Steckleisten im Raster von Arduino oder Raspberry Pi fehlen im Baukasten – der Entwurf baut nur eine eigenständige Platine.'],
  [RASPI, 'Raspberry Pi: Ein Einplatinenrechner und seine 40-polige Steckleiste fehlen im Baukasten – als Steuerung gibt es Mikrocontroller (ESP32, ESP8266, Raspberry Pi Pico, RP2040, ATmega328P, STM32).'],
  ['\\b(?:ne|lm|tlc|icm)[- ]?555\\w*|\\b555(?:er)?[- ]?(?:timer|schaltung|ic)\\b|\\btimer-?ic\\b|multivibrator\\w*|kippstufe\\w*|\\bflip-?flops?\\b|logikgatter\\w*|schieberegister\\w*', 'Timer- und Logikschaltungen (NE555, Kippstufen, Logik-ICs): Solche Bausteine fehlen im Baukasten – Zeitabläufe macht hier die Firmware des ESP32-S3.'],
  ['transistorstufe\\w*|transistorschaltung\\w*|transistorverstärker\\w*|(?:\\d+|zwei|drei|vier)\\s+transistoren\\b|darlington\\w*', 'Transistorstufen: Diskrete Transistorschaltungen fehlen im Baukasten – Lasten schaltet der fertige Lastschalter (N-MOSFET mit Freilaufdiode).'],
  ['\\blora(?:wan)?\\b|\\bsx12[67]\\d\\w*|\\brfm9\\d\\w*', 'LoRa: Ein LoRa-Funkmodul fehlt im Baukasten noch – Funk gibt es nur als WLAN/Bluetooth der Controller (ESP32, ESP8266, Pico W).'],
  ['\\bgps\\b|\\bgnss\\b|\\bneo-?[678]m\\b', 'GPS: Ein GPS-/GNSS-Empfänger fehlt im Baukasten noch.'],
  ['\\busb[- ]?(?:c[- ]?)?pd\\b|power[- ]?delivery|\\bpd[- ]?trigger\\w*', 'USB Power Delivery: Ein PD-Baustein, der mehr als 5 V aushandelt, fehlt im Baukasten – über USB-C gibt es nur 5 V.'],
  ['±\\s*\\d+(?:[.,]\\d+)?\\s*-?\\s*v(?![a-zäöüß])|\\+\\s*/\\s*-\\s*\\d+(?:[.,]\\d+)?\\s*-?\\s*v(?![a-zäöüß])|symmetrische\\w*\\s+(?:versorgung|spannung\\w*)', 'Symmetrische Spannung (±…): Regler und Eingänge für eine negative Spannung fehlen im Baukasten.']
]
/** Stichworte, die inzwischen ein Baustein abdeckt: Ergänzung, Muster, Name für Meldungen */
const SD_KEY = '\\b(?:micro[- ]?)?sd[- ]?(?:karten?|cards?|slot|kartenslot|kartenleser|kartenhalter)\\b|\\bmicro[- ]?sd\\b|\\bsdcard\\b|\\btf[- ]?(?:karten?|cards?)\\b|speicherkarte\\w*'
const OLED_KEY = '\\boled\\w*(?:-?display)?|\\bssd1306\\b'
const ENV_KEY = 'wetterstation\\w*|\\bbme[- ]?280\\b|klimasensor\\w*|(?:temperatur|feuchte|luftdruck)-?sensor\\w*\\s+auf\\s+der\\s+platine'
/** Fühler, die nicht auf der Platine sitzen oder kein BME280 sind */
const OTHER_PROBE = /\bntc\b|thermistor|heißleiter|\bds18|\bdht|\bsht\d|\baht\d|\bpt-?1000?\b|thermoelement|boden-?feucht|holzfeucht|i2c|i²c|qwiic|kabel|abgesetzt|extern|außenfühler|\bmodul/
/** Luftfeuchte oder Raumklima messen: Das kann nur der Klimasensor. Temperatur allein kann auch Wasser oder ein Heizbett meinen und wird gefragt */
function wantsClimate(t: string): boolean {
  return !OTHER_PROBE.test(t) && present(t, '(?<![a-zäöüß-])(?:(?:luft|raum)-?)?(?:feuchte|feuchtigkeit)(?:s?-?(?:mess|sensor|fühler|überwach)\\w*)?(?![a-zäöüß])|(?:raum|innen)-?klima\\w*|luftdruck\\w*')
    && /mess|misst|\bmiss|erfass|überwach|auslesen|protokoll|logg|anzeig|sensor|fühler|regel/.test(t)
}
const IMU_KEY = '\\bimu\\b|lagesensor\\w*|gyro\\w*|beschleunigungssensor\\w*|accelerometer\\w*|\\bmpu-?\\d{4}\\b|\\blsm6\\w*|(?:6|sechs)[- ]?achs\\w*'
const ISENSE_KEY = 'strommess\\w*|stromaufnahme\\w*\\s+(?:messen|erfassen)|(?:strom-?)?verbrauch\\s+[^.;,]{0,50}\\bmessen|strom\\s+(?:\\w+\\s+){0,2}messen|(?:wie\\s?viel|welchen)\\s+strom\\b[^.;,]{0,50}\\b(?:zieht|braucht|verbraucht)|\\bina2[12]\\d\\b'
const RFID_KEY = '\\brfid\\b|\\bnfc\\b|\\brc522\\b|\\bpn532\\b|rfid-?(?:leser|modul|karte)\\w*'
const BUILT: [Extra, string, string][] = [['sd', SD_KEY, 'SD-Karte'], ['pixel', PIXEL_KEY, 'Adressierbare LEDs'], ['oled', OLED_KEY, 'Display'], ['env', ENV_KEY, 'Klimasensor'], ['imu', IMU_KEY, 'Lagesensor'], ['isense', ISENSE_KEY, 'Strommessung'], ['rfid', RFID_KEY, 'RFID/NFC']]
/** SPI auf freien Pins: ESP32 über die GPIO-Matrix, Pico über PIO; beim ESP8266 und ATmega328P liegen die SPI-Pins fest und sind belegt */
export const sdFits = (mcu: string): boolean => /^(esp32|pico|rp2040|stm32g431)/.test(mcu)
/**
 * „Fehlt im Baukasten" in einem (kleingeschriebenen) Text: found = unverneint genannt; skipped = genannt, aber bewusst
 * nicht gemeldet (verneint, Zielgerät statt Controller, I²C-OLED am I²C-Stecker).
 */
function missingIn(t: string): { found: string[]; skipped: string[] } {
  const th = noTarget(t), rated = hideRated(t), of = (re: string) => re === RASPI ? th : re.startsWith(MAINS_V) ? rated : t
  const hit = MISSING.filter(([re]) => present(of(re), re)).map(([, text]) => text)
  // Ein I²C-OLED passt an den I²C-Stecker; ein E-Paper hat seinen eigenen Satz
  const found = hit.filter(m => !(m.startsWith('Display') && (/i2c|i²c|\boled|ssd1306/.test(t) || hit.some(x => x.startsWith('E-Paper')))))
  const skipped = MISSING.filter(([re, text]) => !found.includes(text) && new RegExp(re).test(re.startsWith(MAINS_V) ? rated : t)).map(([, text]) => text)
  for (const [, re, name] of BUILT) if (new RegExp(re).test(t) && !found.some(m => m.startsWith(name))) skipped.push(name + ': im Baukasten')
  return { found, skipped }
}
/** Dimmer und PWM-Lastausgänge („PWM-Dimmer", „dimmbar", „4 PWM-Kanäle", „6 A pro Strang") – Lasten, auch ohne Relais oder Lampe im Text. */
const DIMMER_KEY = '\\bdimm\\w*|\\bpwm[- ]?(?:kan[aä]l\\w*|ausg[aä]ng\\w*|outputs?|channels?|treiber\\w*|steller\\w*|endstufe\\w*)|(?:pro|je)\\s+str[aä]ng\\b|led[- ]?str[aä]ng\\w*|(?:low|high)[- ]?side|\\brgbw?[- ]?(?:controller|steuerung|treiber|dimmer)\\w*|mosfet[- ]?(?:ausg[aä]ng\\w*|schalter|kan[aä]l\\w*)'
/** PWM gewünscht: gedimmt oder geregelt statt nur geschaltet (nicht „PWM-Frequenz" eines Reglers allein – das Wort PWM oder Dimmen muss dastehen). */
const PWM_KEY = '\\bpwm\\b|\\bpwm-|\\bdimm\\w*|pulsweiten\\w*|drehzahl\\s+(?:nach|abhängig|regel|steuer|einstell|(?:mit|über|per)\\s+(?:dem\\s+|einem\\s+)?(?:poti|dreh|handy))\\w*|stufenlos\\w*'
/** Plus schalten: High-Side, P-Kanal, „gemeinsame Masse" der Lasten, „schalte den Plus". */
const HIGH_SIDE = 'high[- ]?side|\\bp[- ]?(?:kanal|channel|ch\\b|fet|mos\\w*)|plus[- ]?(?:schalt\\w*|geschalt\\w*|seitig\\w*)|(?:schalt\\w*|geschaltet\\w*)\\s+(?:ich\\s+|wir\\s+|man\\s+)?(?:den\\s+|das\\s+|die\\s+)?plus\\b|plus\\s+(?:wird\\s+|soll\\s+)?(?:ge)?schalt\\w*|gemeinsame[rnms]?\\s+(?:masse|minus|gnd|ground)|(?:masse|minus|gnd|ground)\\s+(?:ist\\s+|sind\\s+)?gemeinsam|common[- ]?(?:ground|gnd|cathode)|gemeinsame[rnms]?\\s+kathode'
/** Minus schalten: Low-Side, N-Kanal, „gemeinsames Plus" der Lasten, „schalte Masse". */
const LOW_SIDE = 'low[- ]?side|\\bn[- ]?(?:kanal|channel|ch\\b|fet|mos\\w*)|(?:minus|masse)[- ]?(?:schalt\\w*|geschalt\\w*|seitig\\w*)|(?:schalt\\w*|geschaltet\\w*)\\s+(?:ich\\s+|wir\\s+|man\\s+)?(?:den\\s+|das\\s+|die\\s+)?(?:minus|masse)\\b|gemeinsame[rnms]?\\s+plus|\\bplus\\s+(?:ist\\s+|sind\\s+)?gemeinsam|common[- ]?anode|gemeinsame[rnms]?\\s+anode'
/** Schaltseite, die ein (klein geschriebener) Text nennt: high vor low, weil „gemeinsame Masse" eindeutiger ist als ein Bauteilwort. */
export function namedSwitchSide(t: string): SwitchSide | undefined {
  const hi = present(t, HIGH_SIDE), lo = present(t, LOW_SIDE)
  return hi && !lo ? 'high' : lo && !hi ? 'low' : undefined
}
/** „4 Plus schaltende Ausgänge": Die Schaltseite steht zwischen Zahl und Ausgang – für das Zählen weglassen */
const sideless = (s: string): string => s.replace(/(\d\s*(?:x\s*|×\s*)?)(?:(?:plus|minus|masse|high-?side|low-?side)[- ]?schaltende\w*|(?:high|low)[- ]?side)[- ](?=[a-zäöüß-]*(?:ausg|kan[aä]l|schalter))/gi, '$1')
/** „Lauflicht", „Blinklicht": Anzeigen aus LEDs, keine geschaltete Last. */
export const SHOW_LIGHT = '[a-zäöüß-]*(?:lauf|blink|blitz|flacker)licht\\w*'
/** Sensor-Wunsch im Text („Temperatursensor", „BME280", „Wetterstation") – Sensoren selbst baut der Entwurf nicht, es gibt nur den I²C-Stecker. */
const SENSOR_KEY = '[a-zäöüß-]*sensor\\w*|(?:bewegungs|rauch|wasser|gas|präsenz)-?melder\\w*|[a-zäöüß-]*fühler\\w*|\\bbm[ep]\\d{3}\\b|\\bsht\\d\\d\\w*|\\bds18b20\\b|\\bdht\\d\\d\\b|\\bmpu-?\\d{4}\\b|thermometer\\w*|hygrometer\\w*|barometer\\w*|temperaturlogger\\w*|datenlogger\\w*|temperatur(?:mess|erfass|überwach)\\w*|feuchtemess\\w*|wetterstation\\w*'
/** Nennt der Text (unverneint) einen Sensor oder ein Messgerät, das einen braucht? */
export const wantsSensor = (text: string): boolean => present(text.toLowerCase(), SENSOR_KEY)
/** Schaltende und impulsgebende Sensoren (Näherung, Hall, Drehzahl …) – sie gehören an Optokoppler- oder Signaleingang. */
const SWITCH_SENSOR = /näherung|hall|induktiv|kapazitiv|endlage|drehzahl|lichtschranke|reed|\bpir|bewegung|tür|fenster|impuls|schalt|durchfluss|drehgeber|sensor(?:eing[aä]ng|anschl|steck|buchse|port|schnittstelle|klemme)/
/**
 * Welche Art Sensor-Wunsch steht im Auftrag? bus = Messfühler (Temperatur, Feuchte …), für die es nur den I²C-Stecker gibt;
 * input = schaltende Sensoren, ein „Sensoranschluss/-eingang" oder Sensoren, die der Text selbst an Eingänge hängt
 * („4 Eingänge für Sensoren", „Sensor am Signaleingang") – dafür zählen auch Optokoppler- und Signaleingang.
 */
export function sensorWishes(text: string): { bus: boolean; input: boolean } {
  const t = text.toLowerCase(), out = { bus: false, input: false }
  for (const m of t.matchAll(new RegExp(SENSOR_KEY, 'g'))) {
    const a = m.index!, b = a + m[0].length
    if (negBefore(t, a) || negAfter(t, a, b)) continue
    const atInput = /(?:eingäng\w*|eingang\w*|inputs?)\s+(?:für|mit|von|for)\s+(?:[\wäöüß-]+\s+){0,2}$/.test(t.slice(Math.max(0, a - 50), a))
      || /^\s+(?:am|an|auf)\s+(?:[\wäöüß-]+\s+){0,2}[\wäöüß-]*eing[aä]ng/.test(t.slice(b, b + 50))
    if (SWITCH_SENSOR.test(m[0]) || atInput) out.input = true; else out.bus = true
  }
  return out
}
/** Der Auftrag verlangt selbst nur einen Anschluss oder einen Fühler außerhalb der Platine: „Stecker für Sensoren", „Sensor am Kabel", „Qwiic" */
export const plugAsked = (text: string): boolean => /qwiic|stemma|(?:sensor|fühler|i[2²]c)[\wäöüß]*[\s-]*(?:stecker|anschluss|anschlüsse|buchse|schnittstelle|klemme|stiftleiste|port)|(?:stecker|anschluss|anschlüsse|buchse|schnittstelle|klemme|stiftleiste)\w*\s+(?:für|zu)\s+[^.;,]{0,40}(?:sensor|fühler|modul|thermometer)|(?:sensor|fühler|\bbm[ep]\d{3}|\bsht\d\d)[\wäöüß]*[^.;,]{0,30}(?:extern|abgesetzt|am\s+(?:\w+\s+)?kabel|modul|ansteck|anschließ|am\s+\S*stecker)|(?:externe|abgesetzte|angesteckte)\w*\s+(?:\S+\s+)?\S*(?:sensor|fühler)/i.test(text)
/** Messfühler für das, was der BME280 kann, ohne genannten anderen Typ */
export const climateProbe = (text: string): boolean => /temperatur|thermometer|feucht|hygrometer|luftdruck|barometer|klima|wetter|\bbm[ep]\d{3}/i.test(text) && !/\bsht\d\d|\baht\d|\bntc\b|thermistor|\bpt-?1000?\b|thermoelement|boden-?feucht|wasser-?temperatur|infrarot|\bmlx/i.test(text)
export const PLUG_ONLY = 'Sensor als Modul am I²C-Anschluss (auf der Platine ist nur der Anschluss, der Sensor fehlt dort)'
/** Stichwort eines „fehlt im Baukasten"-Satzes: der Teil vor dem Doppelpunkt („SD-Karte"), ohne Klammerzusatz. */
export const missingLabel = (m: string): string => (m.split(':')[0] ?? m).replace(/\s*\(.*$/, '').trim().slice(0, 60) || m.slice(0, 60)

/** „Drucksensor mit 0–10 V Ausgang": Der Ausgang gehört dem Sensor, er ist kein Schaltausgang der Platine. Im Satz gesucht, im Rest geschwärzt */
const noSensorOut = (t0: string, rest: string) => { let r = rest; for (const m of t0.matchAll(/(?:sensor|geber|fühler|messumformer)\w*\s+mit\s+(?:(?!schalt|leistungs)[^.;,]){0,24}?(ausg[aä]ng\w*)/g)) { const e = m.index! + m[0].length; r = r.slice(0, e - m[1].length) + ' '.repeat(m[1].length) + r.slice(e) } return r }
/**
 * Wörter, in denen ein Laststichwort nur steckt: „Tageslicht", „Pflicht", „geschützt", „schützen" (Zeitwort – „2 Schützen" sind
 * Schütze), „Heizungskeller", „Wärmepumpenraum" und „leuchten" als Zeitwort („die LEDs sollen leuchten").
 */
const NOT_A_LOAD = /(?:tages|umgebungs|sonnen|streu|gegen|fremd|neben)licht\w*|(?<![a-zäöüß])licht(?=(?:sensor|messung|schranke|stärke))[a-zäöüß]*|[a-zäöüß]*pflicht\w*|(?<![a-zäöüß])schlicht\w*|[a-zäöüß]*öffentlicht\w*|(?:ge|be|ab)?schütz(?:t\w*|end\w*)|(?<!(?:\d|zwei|drei|vier|den|die)\s*)(?<![a-zäöüß])(?:be|ab)?schützen|(?<=leds?\s+(?:[a-zäöüß]+\s+){0,3})leuchten(?![a-zäöüß])/g
/** Ströme, die weder Last noch Netzteil sind: Sicherung, Ladestrom, Regler, Ruhestrom – davor bzw. dahinter genannt. */
const AMP_OTHER_BEFORE = /(?:sicherung|polyfuse|\bfuse|\bptc|abgesichert|absicherung|ladestrom|geladen|\bladen|laderegler|ladegerät|\bcharg\w*|ruhestrom|stand-?by|schlafstrom|deep-?sleep|leerlaufstrom|regler|\bldo|wandler|sicherungsautomat)(?:en)?[\s:=]*(?:(?:mit|von|bis|max\.?|auf|with|of|at|zu|ca\.?|höchstens|maximal)\s+){0,2}$/
const AMP_OTHER_AFTER = /^[\s-]*(?:(?:träge|flink|t|f)\s+)?(?:fein|schmelz|glas)?(?:sicherung|polyfuse|fuse\b|ptc\b|ladestrom|laden\b|laderegler|lader\b|regler|step-?down|ruhestrom|stand-?by)/
/** Relais sollen auf die Platine bzw. ausdrücklich nicht; ohne Zahl zum Kontakt wird für 3 A gebaut */
const RELAY_ONBOARD = /relais\w*[^.;,]{0,30}(?:auf (?:der|die) platine|onboard|on-board|bestückt|direkt auf)|(?:auf (?:der|die) platine|onboard)[^.;,]{0,20}relais|(?:potential|potenzial)freie[rnms]?\s+(?:relais|kontakt|wechsler|ausg)|relais(?:karte|modul|kontakte)|wechsler/
const RELAY_OUTSIDE = /extern|(?:230|250|400)\s*-?\s*v|netzspannung|nicht auf (?:der|die) platine|relais\s+außen|schütz/
export const RELAY_STD_A = 3
const RELAY_CONTACT = /kontakt|wechsler|schließer|öffner|schaltstrom|schaltleistung|contact|(?:230|250|400)\s*-?\s*v/
/** „je 2 A", „2 A pro Kanal": Strom eines einzelnen Ausgangs oder Motors */
const AMP_PER_BEFORE = /(?:(?:^|[^a-zäöüß])(?:je(?:weils|der|de|des|dem)?|pro|per|each|einzeln)|(?:^|\s)[àa])\s+(?:[a-zäöüß-]+\s+)?(?:(?:mit|bis|zu|max\.?|maximal|ca\.?|etwa|höchstens|up|to)\s+)*$/
const AMP_PER_AFTER = /^\s*(?:\/\s*(?:ausgang|kanal|last|motor|strang|relais|ventil)|(?:max\.?\s+|maximal\s+)?(?:je(?:weils|der|de|des)?|pro|per|each|an\s+jedem)(?![a-zäöüß]))/
/** „zusammen 5 A", „5 A insgesamt": Summe aller Ausgänge */
const AMP_SUM_BEFORE = /(?:zusammen|insgesamt|gesamt[a-zäöüß]*|total|summe)[\s:=]*(?:[a-zäöüß]+\.?\s+){0,3}$/
const AMP_SUM_AFTER = /^\s*(?:zusammen|insgesamt|gesamt|total|in\s+summe|für\s+alle)/
/** Stichwörter der Versorgung für Ströme („24 V 3 A Netzteil") – „Eingänge" gehören nicht dazu. */
const AMP_SUPPLY = /netzteil|netzgerät|labornetz\w*|versorg\w*|(?:ein)?speisung|gespeist|eingang(?![a-zäöüß])|supply|\binput\b|adapter|trafo|akku|batterie|battery|hutschiene|bordnetz|buchse|\busb|stromquelle/g
const DIGIT: Record<string, number> = { zwei: 2, drei: 3, vier: 4, fünf: 5, sechs: 6, acht: 8, zehn: 10, zwölf: 12 }
/** Summe der Lasten aus gezählten Posten; „4 Relais für 4 Pumpen" sind dieselben Ausgänge, „2 Relais und 3 Ventile" sind fünf. */
function loadCount(t: string, hits: CountHit[], how: { word: boolean; unsure?: boolean }): number {
  const sumOf = hits.find(h => /^(?:lastausg|lastschalter)/.test(h.key))
  how.word = hits.every(h => h.word && h.n === 1)
  if (sumOf) return sumOf.n
  // „2 Ausgänge: 1 Pumpe, 1 Lüfter", „4 Kanäle für 2 Pumpen und 2 Lüfter"
  const out = countAll(t, '(?:last|schalt|leistungs|power-?|pwm-?)?ausg[aä]ng\\w*|(?:pwm-?|dimm(?:er)?-?)?kan[aä]le?n?\\b|channels?\\b|outputs?\\b')[0]
  if (out && out.end <= hits[0].at && /^[^.;]{0,24}?(?:[:(]|\s-\s|–|für|for|mit|with)[^.;,]{0,12}$/.test(t.slice(out.end, hits[0].at))) { how.word = false; return out.n }
  let n = hits[0].n, linked = 0, added = false
  for (let i = 1; i < hits.length; i++) {
    const h = hits[i], p = hits[i - 1], gap = t.slice(p.end, h.at).replace(/^[a-zäöüß]*/, '')
    if (REF_BEFORE.test(t.slice(Math.max(0, h.at - 12), h.at))) continue
    if (!ADD_LINK.test(gap)) { linked += h.n; continue }
    // „4 Relais, 4 Pumpen": zwei Arten mit gleicher Zahl – dieselben Ausgänge oder acht? Nachfragen.
    if (!linked && h.n === p.n && h.n > 1 && !/und|and|sowie|plus|[+&]/.test(gap) && [h.key, p.key].filter(k => /relais|relay/.test(k)).length === 1) { how.unsure = true; continue }
    if (linked) { linked += h.n; added = true } else n += h.n
  }
  return linked && (added || !/relais|relay|ausg/.test(hits[0].key)) ? Math.max(n, linked) : n
}
/** Wandelt eine Platinengröße im Text in mm; 'case' = nur das Gehäusemaß steht da (die Platine muss kleiner sein). */
function boardSize(t: string): { w: number; h: number } | 'case' | undefined {
  let box = false
  for (const m of t.matchAll(/(?<![\d.,])(\d+(?:[.,]\d+)?)\s*(mm|cm)?\s*(?:x|×|\*|mal)\s*(\d+(?:[.,]\d+)?)\s*(mm|cm)?(?:\s*(?:x|×|\*)\s*\d+(?:[.,]\d+)?\s*(mm|cm)?)?(?![\w.,]*\d)/g)) {
    const pre = t.slice(Math.max(0, m.index! - 26), m.index), post = t.slice(m.index! + m[0].length, m.index! + m[0].length + 22), unit = m[5] ?? m[4] ?? m[2]
    const onBoard = /(?:platine|board|leiterplatte|pcb|größe|format|maße|abmessung)[a-zäöüß]*\W*(?:[a-zäöüß]+\W+){0,2}$/.test(pre) || /^\W*(?:große?n?\s+)?(?:platine|board|leiterplatte|pcb)/.test(post)
    if (!unit && !onBoard) continue
    // „Feinsicherung 5x20 mm", „Display 25 x 14 mm": Maß eines Bauteils
    if (!onBoard && (/(?:sicherung|fuse|display|oled|lcd|kühlkörper|modul|sensor|klemme)[a-zäöüß]*\W*(?:[a-zäöüß]+\W+)?$/.test(pre) || /^\W*(?:[a-zäöüß]*sicherung|fuse|display|oled|lcd|kühlkörper|modul)/.test(post))) continue
    if (!onBoard && (/(?:gehäuse|case|enclosure|box|dose|schaltkasten)[a-zäöüß]*\W*(?:[a-zäöüß]+\W+)?$/.test(pre) || /^\W*(?:[a-zäöüß]*gehäuse|case\b|enclosure|box\b|dose)/.test(post))) { box = true; continue }
    const k = unit === 'cm' ? 10 : 1
    return { w: r1(num(m[1]) * k), h: r1(num(m[3]) * k) }
  }
  return box ? 'case' : undefined
}
/** Zellen in Reihe: n = Anzahl (0 = keine Angabe), ask = mehrere Zellen, aber weder „in Reihe" noch „parallel" gesagt. */
function seriesCells(raw: string): { n: number; ask?: boolean } {
  const t = raw.toLowerCase()
  if (!BATTERY_RE.test(t) && !/\b\d\s?s\d+p\b|\d\s?s[\s-]*pack/.test(t)) return { n: 0 }
  // „2S LiPo", „LiPo 3S", „3S2P" – aber nicht „nach 2 s", „alle 10 s": Kleines s oder ein Leerzeichen zählt nur direkt am Akku-Wort
  for (const m of raw.matchAll(/(?<![\w.,])([1-9]|1[0-4])(\s?)([sS])(\d+[pP])?(?![\wäöüß])/g)) {
    const pre = t.slice(Math.max(0, m.index! - 24), m.index), post = t.slice(m.index! + m[0].length, m.index! + m[0].length + 16)
    const time = /(?:^|[^a-zäöüß])(?:nach|alle|für|in|jede[nr]?|binnen|innerhalb(?:\s+von)?|ca\.?|etwa|rund|max\.?|maximal|min\.?|mindestens|höchstens|länger\s+als|mehr\s+als|unter|über|bis(?:\s+zu)?|von|after|every|for|within|\w*(?:zeit|verzögerung|dauer|intervall|takt|delay|timeout))\s*:?\s*$/.test(pre)
    const cell = '(?:li-?ion|li-?po|lipo|lifepo|akku|pack|batterie|battery|zellen|18650)'
    const next = new RegExp(`^[\\s-]*${cell}`).test(post), prev = new RegExp(`${cell}[a-z0-9-]*[\\s:(,-]*$`).test(pre) && !/\s$/.test(m[2]) || new RegExp(`${cell}[a-z0-9-]*[\\s:(-]*$`).test(pre) && /^\s*(?:$|[,.;)]|(?:mit|und|with|and)\s)/.test(post)
    if (m[4] || next || (!time && (prev || (m[3] === 'S' && !m[2])))) return { n: Number(m[1]) }
  }
  const z = /(?<![\w.,])([2-9]|1[0-4]|zwei|drei|vier|fünf|sechs|two|three|four)[ -]?(?:x\s*|stück\s+)?(li-?ion-?|li-?po-?|lifepo4?-?)?\s*(?:(?:18650|21700)(?:er)?[- ]?(?:li-?ion-?)?(?:zellen|akkus|cells)?|zellen|cells|akkus)(?![a-zäöüß])/.exec(t)
  if (!z) return { n: 0 }
  const n = Number(z[1]) || WORDS[z[1]] || 0
  if (/parallel/.test(t)) return { n: 1 }
  return /in\s+(?:reihe|serie|series)|seriell|hintereinander/.test(t) ? { n } : { n, ask: true }
}
const LEAD = /blei-?(?:akku|batterie|gel|säure|vlies)|\bagm\b|(?<![a-zäöüß])(?:auto|starter|kfz-?|pkw-?|lkw-?|motorrad|motorroller|roller|boots|traktor|trecker|versorgungs|bordnetz)-?batterie|batterie\s+(?:vom|im|aus\s+dem|des)\s+(?:auto|motorrad|lkw|pkw|traktor|wohnmobil)|lead[- ]acid|car\s+battery/
/** Eine genannte Quelle, die an die Klemme gehört und nie an einen Li-Ion-Lader: Bleibatterie, Mignonzellen, 9-V-Block */
export const cellsAtTerminal = (t: string): boolean => LEAD.test(t) || /(?<![a-zäöüß])(?:\d+|zwei|drei|vier|fünf|sechs|acht)\s*(?:[x×]\s*|stück\s+)?(?:aaa?|mignon|micro|baby|mono|alkali\w*)(?![a-zäöüß])|aaa?\s*[x×]\s*\d|9\s*-?\s*v(?:olt)?[\s-]{0,2}block/.test(t)
/** „Batterien", „batteriebetrieben" ohne Art, Größe oder Spannung – anders als „Akku" heißt das nicht aufladbar */
export const vagueCells = (s: string): boolean => { const t = s.replace(BACKUP_CELL, ' '); return /batterie|battery|batteries/.test(t) && !/akku|li-?ion|li-?po|lipo|lifepo|18650|21700|knopfzell|cr\s?-?\d{4}|\d\s?s\b|\d\s*m?ah\b|\d\s*-?\s*v(?:olt)?[\s-]{0,2}(?:block)?[\s-]?batter|batter[a-z]*[\s,]{1,2}(?:mit\s+|von\s+)?\d+(?:[.,]\d+)?\s*-?\s*v/.test(t) && !cellsAtTerminal(t) && !/(?:ohne|kein\w*)\s+batterie/.test(t) }
/** Eingangsbereich aus der Quelle, wo ±10 % oder die Li-Ion-Spanne falsch wären: Blei- und LiFePO4-Akku, Kfz-Bordnetz, Mignonzellen. */
function sourceRange(t: string, v: number | undefined, cells: number): { vMin: number; vMax: number } | undefined {
  // LiFePO4: 2,5 V leer bis 3,65 V Ladeschluss je Zelle, nominal 3,2 V
  if (/lifepo|\blfp\b/.test(t)) { const n = cells || (v ? Math.max(1, Math.round(v / 3.2)) : 0); return n > 1 ? { vMin: r1(n * 2.5), vMax: r1(n * 3.65) } : undefined }
  // Blei: Entladeschluss 1,75 V, Zyklenladung bis 2,45 V je Zelle (2 V nominal). Ohne Zahl gilt die übliche Nennspannung: 12 V, im Lkw 24 V
  if (LEAD.test(t) && (v === undefined || v < 4 || v % 2 !== 0)) v = /lkw|\btruck\b/.test(t) ? 24 : 12
  if (v === undefined) return undefined
  if (LEAD.test(t) && v % 2 === 0) return { vMin: r1(v / 2 * 1.75), vMax: r1(v / 2 * 2.45) }
  // Kfz-Bordnetz: Betriebsbereich nach ISO 16750-2, 9–16 V (12-V-Netz) bzw. 16–32 V (24-V-Netz)
  if (/bordnetz|\bkfz\b|\bpkw\b|\blkw\b|\bim\s+auto\b|\bin\s+(?:the|a)\s+car\b|zigarettenanzünder|automotive/.test(t) && !/netzteil/.test(t) && (v === 12 || v === 24)) return v === 12 ? { vMin: 9, vMax: 16 } : { vMin: 16, vMax: 32 }
  return undefined
}
const overVoltText = (vs: number[]) => `${vs.map(v => String(v).replace('.', ',')).join(' V, ')} V: Der Entwurf baut nur Kleinspannung bis 60 V, die Regler im Baukasten vertragen höchstens 32 V am Eingang.`
/** „3 AA", „3x AAA", „AA x4": Mignon- und Micro-Zellen, auch ohne das Wort Batterie (nur groß geschrieben) */
const AA_BARE = /(?<![\wäöüß.,-])(\d{1,2}|zwei|drei|vier|fünf|sechs|acht)\s*(?:[x×]\s*|stück\s+)?(AAA?)(?![\wäöüß]|[\s-]*(?:batter|zelle|akku|cell|alkali))/g, AA_AFTER = /(?<![\wäöüß])(AAA?)\s*[x×]\s*(\d{1,2})(?![\wäöüß]|[.,]\d)/g
const LFP_LABEL = 'LiFePO4-Zelle', LFP_TEXT = LFP_LABEL + ': Der Laderegler im Baukasten lädt bis 4,2 V (Li-Ion) – für LiFePO4 (3,65 V) wäre das gefährlich, ein passender Laderegler fehlt.'
export const wishesLfp = (text: string): boolean => present(text.toLowerCase(), 'lifepo\\w*|\\blfp\\b')
/**
 * „Ohne das weiterbauen": nimmt den Punkt aus „fehlt im Baukasten". Bei der LiFePO4-Zelle fällt der ganze Akkuteil weg – sonst stünde der
 * Li-Ion-Lader (4,2 V) samt Stecker doch auf der Platine, und jemand steckt die gewünschte Zelle dort an.
 */
export function withoutMissing(req: Requirements, gone: (sentence: string) => boolean): Requirements {
  const rest = req.missing?.filter(m => !gone(m)), o: Requirements = { ...req }
  if (rest?.length) o.missing = rest; else delete o.missing
  if (!req.missing?.some(m => gone(m) && missingLabel(m) === LFP_LABEL) || o.power.source !== 'battery') return o
  return { ...o, power: { source: 'usb', vMin: 4.5, vMax: 5.5 }, features: o.features.filter(f => f !== 'lipo') }
}

/**
 * Liest die Anforderungen aus einem Satz (deutsch oder englisch). known nennt die Felder, die sicher erkannt sind –
 * alle anderen stehen auf Vorgabewerten, und openQuestions fragt die nötigen davon nach.
 */
export function parseRequirements(text: string): { req: Requirements; known: string[] } {
  // Tippfehler in Fachwörtern vorab geradeziehen; der Satz des Nutzers bleibt als summary unverändert
  // Pufferbatterie der Uhr gleich lang ausblenden (die Stellen in raw und t müssen zueinander passen, siehe CAN)
  // „netzteil 5v,60 pro meter,10m": Komma ohne Leerzeichen ist eine Aufzählung, keine Kommazahl
  const typed = fixTypos(thousands(text.trim())).text.replace(/([a-zäöüß%)]),(?=\d)/gi, '$1, ').replace(AA_BARE, (_, n: string, k: string) => `${n} ${k}-Batterien`).replace(AA_AFTER, (_, k: string, n: string) => `${n} ${k}-Batterien`), raw = plainUnits(countOrder(typed)), t0 = raw.toLowerCase().replace(BACKUP_CELL, m => ' '.repeat(m.length)), io = readIo(t0, present), t = noSensorOut(t0, io.rest)
  const r = defaultRequirements(text.trim())
  const known = new Set<string>()
  const f = new Set<Feature>()
  // Text für Anzahlen: „ein Dutzend" = 12, „ein paar"/„einige" ist keine Anzahl (sonst würde aus „ein" eine 1)
  const tc = t.replace(/\b(?:ein(?:em|es)?|a)\s+(dutzend|dozen)\b/g, '12').replace(/\b(?:ein|a)\s+(?:paar|bisschen|few|couple(?:\s+of)?)\b|\beinige\b|\bmehrere\b|\bseveral\b/g, 'paar')
  const miss = missingIn(t).found
  if (miss.length) r.missing = miss

  // Name: der Anfang bis zum ersten „mit/with/für" oder Satzzeichen – kurz genug für einen Dateinamen
  // „Baue mir eine kleine Drohne" heißt „kleine Drohne", nicht „Baue mir eine kleine"
  // Gruß und „ich hab im Keller eine …" gehören nicht in den Namen
  const wanted = typed.replace(/^\s*(?:moin|hallo|hi|hey|servus|guten\s+\p{L}+)(?:\s+(?:zusammen|claude|leute))?\s*[,.!:–-]\s*/iu, '').replace(/^\s*für\s+[^:,.]{2,30}:\s*(?=\p{L})/iu, '').replace(/^\s*ich\s+hab\w*\s+(?:(?:im|am|beim|in\s+\S+|auf\s+\S+)\s+\S+\s+)?(?:eine?n?|nen?)\s+(?=\p{Lu})/iu, '').replace(/^\s*brauche\s+/i, 'Ich brauche ').replace(/^\s*(?:bitte\s+)?(?:(?:bau|mach|erstell|entwirf|entwickl|design)\w*|ich\s+(?:brauche|möchte|will|hätte\s+gern\w*))\s+(?:(?:mir|uns)\s+)?(?:bitte\s+)?(?:mal\s+)?(?:(?:eine?n?|den|die|das)\s+)?(?=\S)/i, '').replace(/^[a-zäöü]/, c => c.toUpperCase())
  // „Platine für eine kleine Drohne" heißt „Kleine Drohne": Der erste Teil sagt nichts über das Gerät
  const forIt = /^(?:(?:kleine|einfache)\s+)?(?:platine|leiterplatte|board|pcb|schaltung|elektronik)\s+(?:für|for)\s+(?:(?:eine?n?|den|die|das|meine?n?|unsere?n?|an?|the|my)\s+)?(?=\p{L})/iu
  const plainName = (wanted || typed).replace(forIt, '').replace(/^\p{Ll}/u, c => c.toUpperCase())
  const words = plainName.split(/[,.;:!?]|\s(?:mit|with|für|for|und|and)\s/i)[0].trim().split(/\s+/)
  const cut = words.findIndex((w, i) => i > 0 && /^\d/.test(w))   // „Motorsteuerung 2 DC-Motoren" → „Motorsteuerung"
  const head = words.slice(0, Math.min(4, cut > 0 ? cut : 4)).join(' ').replace(/(?:\s+(?:an|am|auf|aus|in|im|bei|über|per|via|zur?|zum|von|vom|bis|fürs?|die|der|das|at|on))+$/i, '')
  // „Eine Steuerung für mein Garagentor": „Steuerung" allein sagt auf dem Bestückungsdruck nichts
  const goal = /^(?:steuerung|platine|board|schaltung|gerät|regelung|modul|leiterplatte)$/i.test(head) ? /\sfür\s+(?:(?:meine?[nmrs]?|die|das|den|der|eine?[nmrs]?|unsere?[nmrs]?)\s+)?([A-ZÄÖÜ][a-zäöüß-]{2,})/.exec(wanted)?.[1] : undefined
  // „Platine für 10 Meter WS2812 LED Streifen", „eine Platine mit Akku und Motor": Das Gerät steht erst hinter „für" oder „mit"
  const vague = !goal && /^(?:eine?\s+)?(?:platine|board|pcb|schaltung|gerät|modul|leiterplatte|elektronik)$/i.test(head) ? /\s(?:für|mit|for|with)\s+(?:\d+(?:[.,]\d+)?\s*(?:m|meter|cm|x|×|stück)?\s+)?(?:(?:eine?[nmr]?|den|die|das|der|dem)\s+)?([\p{L}\d][^,.;:!?]*)/iu.exec(` ${wanted}`)?.[1].split(/\s(?:mit|with|für|for|an|auf|in|im|über|per|via|zum|zur|von)\s/i)[0].trim().split(/\s+/).slice(0, 4).join(' ').replace(/\s+(?:und|and|oder|\d+)$/i, '') : undefined
  if (vague) { r.name = vague.replace(/^\p{Ll}/u, c => c.toUpperCase()).slice(0, 40); known.add('name') }
  else if (head) { r.name = (goal ? `${head} ${goal}` : head).slice(0, 40); known.add('name') }

  // Mikrocontroller
  if (/ohne\s+(mikro)?controller|ohne\s+(mcu|prozessor|µc)|kein(en?)?\s+(mikro)?(controller|prozessor|mcu|µc)|rein(e)?\s+hardware|nur\s+hardware|without\s+(an?\s+)?(mcu|micro-?controller|processor)|no\s+(mcu|micro-?controller|processor)/.test(t)) { r.mcu = 'none'; known.add('mcu') }
  // ausdrücklich genannter Controller (Katalog): gilt, auch wenn es dafür noch keinen Baustein gibt – die Prüfung hält dann
  // an und fragt nach, statt still den ESP32-S3 zu bauen. Zielgeräte („für den Arduino Uno") und Verneintes zählen nicht.
  else if (namedController(t)) {
    r.mcu = namedController(t)!
    // „Pico 2 Relais": Pico 2 (anderer Chip) oder Pico und zwei Relais? Nicht raten.
    if (r.mcu === 'pico' && PICO_2_WHAT.test(t)) known.add('ask:pico2'); else known.add('mcu')
  }
  // Zigbee, Thread und Matter: das Funkgerät dafür hat nur der ESP32-C6
  else if (present(t, `${MESH}|${MATTER}`)) { r.mcu = 'esp32c6'; known.add('mcu') }
  // allgemeine Stichwörter („ESP32" ohne Variante, „Mikrocontroller", „Steuerung", WLAN …): die Vorgabe. „Arduino" ohne Typ
  // und ESP32-Varianten ohne Baustein stehen im Katalog (nicht baubar → Rückfrage) und landen deshalb nie hier.
  else if (new RegExp(`esp[- ]?32|\\besp\\b|mikrocontroller|micro-?controller|\\bmcu\\b|controller|steuerung|${WLAN}|bluetooth|\\bble\\b|\\biot\\b|firmware|handy|smartphone|\\bapp\\b|heimnetz`).test(noTarget(t).replace(/\barduino\w*/g, ' '))) { r.mcu = 'esp32s3'; known.add('mcu') }

  // Funktionen
  // „Funk", „Funkmodul" – aber nicht „Funktion", „funktioniert", „Funktionen"
  if (present(t, WLAN + '|bluetooth|\\bble\\b|\\bfunk(?!tion)|wireless|\\biot\\b|handy|smartphone|\\bapp\\b|heimnetz|' + MESH + '|' + MATTER)) f.add('wifi')
  if (present(t, 'usb[- ]?(?:(?:to|zu|auf)[- ]?)?(?:seriell|serial|uart)|ch340|ftdi|cp210|uart[- ]?(?:bridge|br[üu]cke|wandler|adapter)')) f.add('usb-serial')
  // „can" ist im Englischen ein Hilfsverb: nur großgeschrieben oder mit Bus/Transceiver/TWAI
  const canAt = [...raw.matchAll(/\bCAN\b/g)].map(m => m.index!)
  if (canAt.some(a => !negBefore(t, a) && !negAfter(t, a, a + 3)) || present(t, 'can[- ]?bus|canbus|\\btwai\\b|can[- ](?:schnittstelle|interface|transceiver|anschluss)')) f.add('can')
  if (present(t, 'rs-?485|modbus')) f.add('rs485')
  if (present(t, 'i2c|i²c|\\biic\\b|qwiic|stemma')) f.add('i2c')
  if (present(t, 'quarz|crystal|oszillator')) f.add('crystal')
  // DC-Motoren; Schrittmotoren und BLDC stehen unter „fehlt im Baukasten"
  const tm = t.replace(/schrittmotor\w*|stepper\w*|\bbldc[\w-]*|brushless[\w-]*/g, ' ').replace(AC_MOTOR, ' ').replace(/motor(?:rad|räder|roller|boot|haube|raum|säge)[a-zäöüß]*/g, ' ')
  const tNoAc = t.replace(AC_MOTOR, m => ' '.repeat(m.length))
  if (present(tm, 'motor|h-?br(?:ü|ue)cke|h-?bridge')) {
    f.add('motor')
    const mc = tc.replace(/schrittmotor\w*|stepper\w*/g, ' '), n = countSum(mc, '[a-zäöüß-]*motor|antrieb')
    // ohne Zahl („Motoren", „mehrere Motoren", „Motor 36 V"): nachfragen – der Treiber kann einen oder zwei
    if (n) { r.counts.motor = n; known.add('counts.motor') } else if (/motor(?:en|s)?(?![a-zäöüß])/.test(mc)) known.add('ask:counts.motor')
  }
  // Lasten: Relais, Ventile, LED-Streifen … – alles, was ein Lastschalter gegen Masse schaltet
  // Jedes Stichwort mit Wortanfang: sonst träfe „loads" in „uploads", „last" in „Palast", „fan" in „infant"
  // Zusammensetzungen sind erlaubt, wo das Wort eindeutig ist („Dosierpumpe", „Gehäuselüfter", „Schützspule", „Ankerlicht")
  const LOAD_KEY = '(?:[a-zäöüß]*relais|led[- ]?kan[aä]le?n?\\b|\\b(?:relay|lastausg[aä]ng\\w*|lastschalter|last(en)?\\b|loads?\\b|valves?\\b|solenoids?\\b|fans?\\b|pumps?\\b|led[- ]?strips?\\b|heaters?\\b|lamps?\\b)|[a-zäöüß]*(?:ventil\\w*|l[üu]fter\\w*|pumpen?\\b|spulen?\\b|schütz\\w*|schuetz\\w*|summer\\b|strahler\\b|leuchten?\\b|heiz\\w*|lampen?\\b|sirenen?\\b|hupen?\\b|blitzlampen?\\b|(?:ver)?nebler\\b|elektromagnete?n?\\b|magneten?\\b|buzzer\\b|licht(?:er)?\\b|t[üu]r[öo]ffner\\w*)|led[- ]?(?:streifen|leisten?|b[äa]nder|band)\\b|(?:leucht|licht)-?(?:streifen|b[äa]nder|band|leisten?))'
  // „Lauflicht", „Blinklicht" sind Anzeigen aus LEDs, keine geschaltete Last („Licht schalten", „Rücklicht" bleiben Lasten)
  // „Tageslicht", „Pflicht", „geschützt", „die LEDs sollen leuchten" sind ebenfalls keine Last
  // Ein adressierbarer Streifen hängt an der Datenleitung, nicht an einem Schalter
  const pixels = present(t, PIXEL_KEY) || pixelByVolts(t), strip = (s: string) => pixels ? withoutStripOuts(s).replace(/(?<!\d\s+)(?<![a-zäöüß])[a-zäöüß-]+(?:licht|leuchte|lampe)(?=\s+(?:mit|aus)\s)|(?:led[- ]?)?(?:streifen|strips?|bänder|band)\b/g, m => ' '.repeat(m.length)) : s
  // „Treppenlicht: … ein WS2812B Streifen", „LED-Beleuchtung mit WS2812B": So heißt das Gerät, sein Licht ist der Streifen selbst. Gezählt
  // („2 Lampen"), angereiht („und eine Leuchte") oder mit eigener Spannung bleibt es eine geschaltete Last
  const ownLight = (s: string) => pixels ? s.replace(/(?<![\wäöüß-])(?:led-?)?[a-zäöüß-]*(?:beleuchtung|licht|leuchte|lampe)(?:sdeko|splatine|(?:s?steuerung)|scontroller)?(?![\wäöüß])/g, (m, at: number) => {
    const before = s.slice(Math.max(0, at - 28), at), after = s.slice(at + m.length, at + m.length + 24)
    return /(?:\d|zwei|drei|vier|fünf|sechs|acht)\s*(?:x\s*)?(?:[\wäöüß.-]+\s+)?$|(?:und|sowie|plus|dazu|außerdem|zusätzlich|noch|\+)\s+(?:auch\s+)?(?:eine?n?\s+)?(?:[a-zäöüß]+e[nrs]?\s+)?$|,\s*eine?n?\s+$/.test(before) || /^\s*(?:mit\s+)?(?:12|24)\s*-?\s*v(?![a-zäöüß])|^\s+(?:schalte|dimme)n/.test(after) ? m : ' '.repeat(m.length)
  }) : s
  const noShow = (s: string) => ownLight(strip(s)).replace(new RegExp(SHOW_LIGHT, 'g'), m => ' '.repeat(m.length)).replace(NOT_A_LOAD, m => ' '.repeat(m.length))
  const tl = noShow(sideless(t)), tcl = noShow(sideless(tc))
  // „Lichtsteuerung", „Beleuchtung" sind Lasten, zählen aber nicht als eigene Art neben den genannten Lampen
  // Dimmer und PWM-Ausgänge sind ebenfalls Lasten („PWM-Dimmer, 4 Kanäle, 6 A pro Strang") – wie „Lichtsteuerung" keine eigene Art
  // „2 Ausgänge je 1 A", „4 Schaltausgänge": Ausgänge mit Anzahl bzw. ausdrückliche Schalt-/Leistungsausgänge sind Lasten,
  // auch ohne Relais oder Lampe im Text – analoge Ausgänge (fehlen im Baukasten) und „5-V-Ausgang" (Schiene) nicht
  const OUT_KEY = '(?:last|schalt|leistungs|power-?|pwm-?)?ausg[aä]ng\\w*|\\boutputs\\b'
  const noAnalog = (s: string) => s.replace(new RegExp(ANALOG_KEY, 'g'), m => ' '.repeat(m.length))
  const outLoad = present(noAnalog(tl), '(?:schalt|leistungs)ausg[aä]ng\\w*|schalt-?aktor\\w*|relaisaktor\\w*') || (!!countBefore(noAnalog(tcl), OUT_KEY) && present(noAnalog(tl), OUT_KEY))
  // „8 Kanäle, 24 V, je Kanal 500 mA": Kanäle mit Strom sind Lastausgänge
  const ampChannels = !!countBefore(noAnalog(tcl), 'kan[aä]le?n?\\b') && /(?:jede[rnm]?|je|pro|per)\s+(?:kanal|channel)[^,;.]{0,20}?\d\s*m?a(?![a-zäöüß])|\d\s*m?a\s+(?:je|pro|per)\s+(?:kanal|channel)/.test(tl)
  const relayOnly = /relais|relay/.test(t) && !/ventil|valve|pump|l[üu]fter|fan|heiz|heater|streifen|strip|solenoid/.test(t)
  if (present(tl, LOAD_KEY) || present(tl, 'lichtsteuerung\w*|beleuchtung\w*') || present(tl, DIMMER_KEY) || outLoad || ampChannels) {
    f.add('load')
    const how: { word: boolean; unsure?: boolean } = { word: false }
    const hits = countAll(tcl, LOAD_KEY)
    const n = hits.length ? loadCount(tcl, hits, how) : countBefore(tcl, '(?:last|schalt|leistungs|power-?|pwm-?)?ausg[aä]ng\\w*|(?:pwm-?|dimm(?:er)?-?)?kan[aä]le?n?\\b|channels?\\b|outputs?\\b|str[aä]ng(?:e|en)?\\b|zonen?\\b|dimmer\\b', how)
    // ohne Zahl: verschiedene Lasten zählen („Bilgepumpe und Ankerlicht" = 2); „ein"/„einen" ist schwach – das Modell darf es besser wissen.
    // Die Spule eines Relais oder Schützes („Relais mit 5 V Spule", „Relaisspule", „Schützspule", „Relais mit Magnetspule",
    // „Relais (Magnetspule 12 V)", „Relais, deren Magnetspule 24 V hat", „Relais mit eigener Magnetspule") ist keine eigene Last –
    // eine Magnetspule neben dem Relais („Relais und Magnetspule") schon.
    const coilOf = /relais|relay|schütz|schuetz/.test(t)
    const ownCoil = (m: RegExpMatchArray) => /spulen?$/.test(m[0]) && (/^(?:(?:relais|relay|sch(?:ü|ue)tz)[a-zäöüß-]*)?spulen?$/.test(m[0])
      || /(?:relais|relay|sch(?:ü|ue)tz)[a-zäöüß]*(?:\s+(?:mit|with)\s+|\s*\(\s*|\s*,?\s+(?:deren|dessen|whose)\s+)(?:(?:einer|eine|einem|der|die|ihrer|ihre|seiner|seine|eigener|eigenen|eigene|a|its|their|own)\s+){0,2}(?:\d+(?:[.,]\d+)?\s*-?\s*v(?:olt)?[\s-]*)?$/.test(t.slice(Math.max(0, m.index! - 40), m.index)))
    // „1 Lastausgang für eine Pumpe": das Sammelwort (Lastausgang, Last, load) ist keine zweite Last neben der benannten
    const kindSet = new Set([...tl.matchAll(new RegExp(LOAD_KEY, 'g'))].filter(m => !(coilOf && ownCoil(m))).map(m => m[0]))
    const generic = (k: string) => /^(?:lastausg|lastschalter|last(?:en)?$|loads?$)/.test(k)
    // Eine Last, zwei Namen („Werkstattlampe: LED-Streifen", „Lüftersteuerung … Lüfter", „Lampe … mit Relais") ist ein Ausgang. Eigene Art ist
    // nur, was angereiht dasteht („und", „dazu", Komma) und nicht schon da war; ein Relais schaltet die genannte Last.
    /** Eigener Posten einer Aufzählung: „Lüfter, Relais, Türkontakt" – nur das Wort selbst zwischen Komma, „und" oder Satzende */
    const alone = (m: RegExpMatchArray) => /(?:[,;:]|(?:^|\s)(?:und|sowie|plus|dazu))\s*(?:ein\w*\s+)?$/.test(tl.slice(0, m.index!)) && /^\s*(?:$|[,;.]|(?:und|sowie|plus)(?![a-zäöüß]))/.test(tl.slice(m.index! + m[0].length))
    const kindHits = [...tl.matchAll(new RegExp(LOAD_KEY, 'g'))].filter(m => !(coilOf && ownCoil(m)) && !generic(m[0])), seenKinds = new Set<string>(), others = kindHits.some(m => !/relais|relay|schütz/.test(m[0])), items = kindHits.some(m => !/relais|relay|schütz|steuer|regel/.test(m[0]))
    for (const m of kindHits) {
      const linked = /(?:^|[^\wäöüß])(?:und|sowie|and|plus|dazu|außerdem|noch|auch|sowohl|als)\s+[^,;.:]{0,28}$|[,+&]\s*[^,;.:]{0,28}$/.test(tl.slice(Math.max(0, m.index! - 40), m.index))
      if (!seenKinds.size || linked && !(others && /relais|relay/.test(m[0]) && !/(?:und|sowie|plus|dazu)\s+(?:ein\w*\s+)?$/.test(tl.slice(Math.max(0, m.index! - 14), m.index)) && !(items && alone(m)))) if (![...seenKinds].some(s => s.includes(m[0]) || m[0].includes(s))) seenKinds.add(m[0])
    }
    const kinds = seenKinds.size || kindSet.size
    // „für die Heizung mit einem Relais": Das Relais schaltet die Heizung, das ist ein Ausgang
    const viaRelay = n === 1 && hits.length > 0 && hits.every(h => /relais|relay/.test(h.key))
    r.counts.load = n && !(n === 1 && kinds > 1 && !viaRelay) ? n : Math.max(1, Math.min(kinds, COUNT_MAX))
    if (n && !(n === 1 && how.word)) known.add('counts.load')
    // „2 Lüfter und Pumpe": ein ungezählter Posten neben gezählten – mitzählen, aber nachfragen; „mehrere Ventile", „4 Relais, 4 Pumpen" ebenso
    // „Relais 1 bis 4", „Ausgänge 1-8"
    const span = /(?:relais|relays|ausgäng\w*|kanäle|outputs|channels)\s+1\s*(?:bis|-|–|to)\s*(\d{1,4})(?![\d.,]|\s*(?:v|a|ma|w)(?![a-zäöüß]))/.exec(tl)
    if (!n && span) { r.counts.load = Number(span[1]); known.add('counts.load') }
    const extra = hits.length ? [...tl.matchAll(new RegExp(LOAD_KEY, 'g'))].filter(m => !generic(m[0]) && !(coilOf && ownCoil(m)) && !/(?:^|\s)für\s+(?:(?:den|die|das|ein|eine|einen)\s+)?$/.test(tl.slice(Math.max(0, m.index! - 12), m.index)) && !hits.some(h => m.index! < h.end && m.index! + m[0].length > h.at)
      && (/(?:^|[^\wäöüß])(?:und|sowie|and|plus)\s+$/.test(tl.slice(Math.max(0, m.index! - 8), m.index)) && hits.some(h => h.end <= m.index! && m.index! - h.end < 16) || hits.some(h => h.at >= m.index! && /^[a-zäöüß]*\s+(?:und|sowie|and|plus)\s+$/.test(tl.slice(m.index! + m[0].length, h.at)))
        || alone(m) && (/relais|relay/.test(m[0]) || !/steuer|regel|streifen|schütz/.test(m[0])) && hits.every(h => !/relais|relay/.test(h.key)))) : []
    // „3 Pumpen und 1 Reserve-Ausgang"
    const free = hits.length ? spare(tcl, 'aus') : 0
    if (free) { r.counts.load += free }
    // „5 Lampen, Wasserpumpe, Lüfter": lauter eigene Posten in der Einzahl, da ist nichts offen
    const plain = extra.every(m => alone(m) && !/relais|relay|ventile|pumpen|lampen|leuchten|magnete/.test(m[0]))
    if (extra.length) { r.counts.load += extra.length; if (!plain) known.delete('counts.load') }
    if (extra.length && !plain || how.unsure || (!n && new RegExp(SOME + LOAD_KEY).test(tcl))) { known.delete('counts.load'); known.add('ask:counts.load') }
    // Relaisspulen ziehen typisch 30–150 mA: dann ist die Stromfrage überflüssig
    if (relayOnly) { r.loadCurrent = 0.2; known.add('loadCurrent') }
  }
  // Status-LEDs: ohne LED-Streifen und ohne Betriebs-LED (die ist die Ergänzung pwrled, keine Status-LED am GPIO)
  // „120 LEDs pro Meter" beschreibt einen Streifen, keine 120 Status-LEDs
  const noLed = (s: string) => s.replace(/\d+\s*(?:x\s*)?(?:smd-?\s*)?leds?\s*(?:\/|pro|je|per)\s*(?:m|meter)(?![a-zäöüß])/g, ' ').replace(/led[- ]?(streifen|strips?|leisten?|b[äa]nder|band|strahler|lampen?|leuchten?|spots?|birnen?|kan[aä]l\w*|dimmer\w*|str[aä]ng\w*|treiber\w*|beleuchtung\w*|controller\w*|(?:an)?steuer\w*|regler\w*|platine\w*|projekt\w*)/g, '').replace(PWRLED_RE, ' ')
  // „WS2812 mit 30 LEDs": Das sind die LEDs des Streifens, keine Status-LEDs
  const pixLess = (s: string) => pixels ? withoutStripOuts(s).replace(/(?:ws28\d\d\w?|sk68\d\d\w?|neopixel)[\s-]*leds?(?![a-zäöüß])/g, m => ' '.repeat(m.length)).replace(/\d+\s*(?:x\s*)?(?:rgbw?[- ]?)?leds?(?![a-zäöüß])/, m => ' '.repeat(m.length)).replace(/(?<!\d)(?:1[7-9]|[2-9]\d|\d{3,})\s*leds?(?![a-zäöüß])/g, m => ' '.repeat(m.length)) : s
  const leds = pixLess(noLed(t)), ledsC = pixLess(noLed(tc))
  // Lauflicht/Blinklicht ohne das Wort „LED": trotzdem ein LED-Wunsch – die Anzahl steht dann nicht fest und wird nachgefragt
  const show = present(t, SHOW_LIGHT)
  if (present(leds, '\\bleds?\\b|\\bled-|leuchtdiode|status-?anzeige') || show) {
    f.add('led')
    // „3 rote und 2 grüne LEDs" = 5
    const n = countSum(ledsC.replace(new RegExp(`${NUM}\\s+((?:rot|grün|gelb|blau|weiß|weiss|orange|amber|red|green|blue|yellow|white)[a-zäöüß]*)(?=\\s*(?:,|und|and)\\s)(?=[^.;]{0,40}\\bleds?\\b)`, 'g'), '$1 leds'), '\\bleds?\\b|\\bled-|leuchtdiode')
    r.counts.led = n ?? (/lauflicht/.test(t) && show ? 8 : /anzeige|display|indicator/.test(leds) ? 4 : 1)
    if (n) known.add('counts.led'); else if (show) known.add('ask:counts.led'); else if (/\bleds\b|leuchtdioden/.test(ledsC)) known.add('ask:leds')   // „LEDs" ohne Zahl
  }
  // Ströme: gehören zur Last, zum Motor oder zum Netzteil – entschieden im selben Satzteil („24 V 3 A Netzteil mit 4 Relais":
  // 3 A liefert das Netzteil). Ohne Stichwort im Satzteil zählt das letzte davor; steht keins da, bleibt der Strom offen und
  // openQuestions fragt nach der Last. Mehrere Lastströme: der größte, denn ein Baustein deckt alle Ausgänge ab.
  const LOADS = new RegExp(`${LOAD_KEY}|${OUT_KEY}|${DIMMER_KEY}|kan[aä]le?n?\\b`, 'g')
  let ownAmp = false
  for (const m of t.matchAll(/(?<![\d.,])(\d+(?:[.,]\d+)?)\s*-?\s*(ma|a|milliampere|amp(?:ere|s)?)(?![a-zäöüß])/g)) {
    if (m[2] === 'ma' && num(m[1]) === 20 && inSignalRange(t, m.index!, /(?:^|[^\d.,])[04]\s*-\s*$/)) continue   // „4-20 mA" ist ein Signal, kein Laststrom
    const a = num(m[1]) / (/^m/.test(m[2]) ? 1000 : 1)
    if (!(a > 0 && a <= 100)) continue
    const at = m.index!, end = at + m[0].length, pre = t.slice(Math.max(0, at - 44), at), post = t.slice(end, end + 44)
    if (NEG_NUM.test(pre) || AMP_OTHER_BEFORE.test(pre) || AMP_OTHER_AFTER.test(post)) continue
    const per = AMP_PER_BEFORE.test(pre) || AMP_PER_AFTER.test(post)
    if (!per && (AMP_SUM_BEFORE.test(pre) || AMP_SUM_AFTER.test(post))) continue   // „zusammen 5 A": sagt nichts über den einzelnen Ausgang
    // „24 V 3 A", „24 V / 3 A", „24 V mit 3 A" ist eine Angabe: von der Spannung aus suchen
    const va = /\d+(?:[.,]\d+)?\s*-?\s*v(?:olt)?(?:\s+dc)?\s*(?:(?:,|\/|und|and|mit|with|bei|@|at)\s*)?$/.exec(pre), a0 = va ? at - (pre.length - va.index) : at
    const [s0, e0] = clauseOf(t, a0, end), c = t.slice(s0, e0), cl = tl.slice(s0, e0)
    // „5-V-Ausgang mit 2 A": Strom der Schiene, nicht der Last
    if (/(?:^|[^\d.,])(?:5|3[.,]3)\s*-?\s*v(?:olt)?[\s-]*(?:ausgang|schiene|rail|output)|(?:schiene|rail)\s+(?:mit\s+)?(?:5|3[.,]3)\s*v/.test(c)) continue
    const dist = { load: f.has('load') ? nearest(cl, LOADS, a0 - s0, end - s0) : -1, motor: f.has('motor') ? nearest(c, MOTOR_CUE, a0 - s0, end - s0) : -1, supply: per ? -1 : nearest(c, AMP_SUPPLY, a0 - s0, end - s0) }
    let role = (['load', 'motor', 'supply'] as const).filter(k => dist[k] >= 0).sort((x, y) => dist[x] - dist[y])[0]
    if (!role) {
      const last = (re: RegExp, src: string) => Math.max(-1, ...[...src.slice(0, a0).matchAll(re)].map(x => x.index! + x[0].length))
      const p = { load: f.has('load') ? last(LOADS, tl) : -1, motor: f.has('motor') ? last(MOTOR_CUE, t) : -1, supply: per ? -1 : last(AMP_SUPPLY, t) }
      role = (['load', 'motor', 'supply'] as const).filter(k => p[k] >= 0).sort((x, y) => p[y] - p[x])[0]
      if (!role && per) role = f.has('load') ? 'load' : f.has('motor') ? 'motor' : role
    }
    if (role === 'motor') { const kind = motorAmpKind(pre, post); if (kind) r[kind] = Math.max(r[kind] ?? 0, r2(a)); r.motorCurrent = Math.max(known.has('motorCurrent') ? r.motorCurrent ?? 0 : 0, r2(a)); known.add('motorCurrent') }
    else if (role === 'load') {
      // „Relais, Kontakte 10 A", „Relais 10 A/250 V": Strom des Kontakts – der Lastausgang trägt nur die Spule (typisch 30–150 mA)
      if (relayOnly && a >= 1 && RELAY_CONTACT.test(c) && !/spule|coil/.test(c)) { if (a <= RELAY_MAX_A && !RELAY_OUTSIDE.test(t)) r.relayAmps = Math.max(r.relayAmps ?? 0, r2(a)); continue }
      // „Dimmer 24 V 5 A, 4 Kanäle, max. 1,25 A pro Kanal": die Angabe je Kanal gilt, die Zahl beim Sammelwort ist die Summe
      const own = per || nearest(cl, new RegExp(LOAD_KEY, 'g'), a0 - s0, end - s0) >= 0
      if (!own && ownAmp) continue
      r.loadCurrent = Math.max(known.has('loadCurrent') && !(relayOnly && r.loadCurrent === 0.2) && (ownAmp || !own) ? r.loadCurrent ?? 0 : 0, Math.max(r2(a), 0.001)); known.add('loadCurrent')
      if (own) ownAmp = true
    }
  }
  // Leistung je Last („4 LED-Streifen je 60 W bei 24 V"): I = P / U, wenn genau eine Spannung im Satzteil steht
  // Steht die Spannung nicht dabei oder ist offen, ob die Leistung für alle gilt, wird gefragt – ein kleinerer Strom daneben
  // („Heizpatrone 40 W, Lüfter 0,1 A") darf nicht für alle Ausgänge gelten.
  if (f.has('load') && !relayOnly) for (const m of t.matchAll(/(?<![\d.,])(\d+(?:[.,]\d+)?)\s*-?\s*(?:w|watt)(?![a-zäöüß])/g)) {
    const at = m.index!, end = at + m[0].length, [s0, e0] = clauseOf(t, at, end), c = tl.slice(s0, e0), us = [...c.matchAll(/(?<![\d.,-])(\d+(?:[.,]\d+)?)\s*-?\s*v(?:olt)?(?![a-zäöüß])/g)].map(x => num(x[1]))
    if (nearest(c, LOADS, at - s0, end - s0) < 0) continue
    const own = AMP_PER_BEFORE.test(t.slice(Math.max(0, at - 44), at)) || AMP_PER_AFTER.test(t.slice(end, end + 44)) || r.counts.load === 1 || !countAll(c, LOAD_KEY).some(h => h.n > 1)
    const i = us.length === 1 && us[0] >= 3 && us[0] <= 60 ? r2(num(m[1]) / us[0]) : undefined, had = known.has('loadCurrent') ? r.loadCurrent ?? 0 : 0
    if (own && i !== undefined) { r.loadCurrent = Math.max(had, i); known.add('loadCurrent') }
    else if (had && (i === undefined || i > had)) { known.delete('loadCurrent'); break }
  }
  // Relais ausdrücklich auf der Platine oder als potentialfreier Kontakt: Baustein mit Relais statt Lastausgang
  if (relayOnly && r.relayAmps === undefined && RELAY_ONBOARD.test(t) && !RELAY_OUTSIDE.test(t)) r.relayAmps = r.loadCurrent !== undefined && r.loadCurrent > 0.2 ? Math.min(r.loadCurrent, RELAY_MAX_A) : RELAY_STD_A
  if (r.relayAmps !== undefined) r.loadCurrent = 0.2
  // Schaltseite und PWM der Lastausgänge: „gemeinsame Masse, also schalte ich den Plus", „P-Kanal", „Low-Side", „PWM-Dimmer"
  if (f.has('load')) {
    const side = namedSwitchSide(t)
    if (side) { r.switchSide = side; known.add('switchSide') }
    if (present(t, PWM_KEY)) { r.pwm = true; known.add('pwm') }
  }

  // Spannungen: Eingang, Motor oder gewünschte Schiene – je nach dem nächsten Stichwort
  // Kandidaten für den Eingang sammeln; gewählt wird der mit dem nächsten Versorgungs-Stichwort, ohne Stichwort der erste
  // („LED-Streifen 12 V, Netzteil 24 V" → 24 V)
  const vinCand: { v: number; lo?: number; tol?: number; top?: boolean; dp: number; battery: boolean; at: number }[] = []
  const outMissing: number[] = [], railsNamed = new Set<number>(), overVolt: number[] = [], loadVolts: { v: number; at: number }[] = []
  /** 5 V, die weder Eingang noch Motor-/Lastspannung noch erkennbar eine Schiene sind – am Ende wird danach gefragt */
  const loose5: { at: number; usb: boolean }[] = []
  const VOLT = /(\d+(?:[.,]\d+)?)\s*-?\s*(?:v|volt)(?![a-zäöüß])/g
  for (const m of t.matchAll(VOLT)) {   // auch „6-V-Motor"
    const v = num(m[1]), b = m.index! + m[0].length
    let a = m.index!
    if (NEG_NUM.test(t.slice(Math.max(0, a - 30), a)) || negAfter(t, a, b)) continue   // „nicht 12 V, sondern 24 V", „24 V statt 12 V"
    // über 60 V, aber keine Netzspannung (die steht unter „fehlt im Baukasten"): nennen, statt sie still zu übergehen
    if (v > 60 && !new RegExp('^(?:' + MAINS_V + ')').test(t.slice(a)) && !isRated(t, a, b)) overVolt.push(v)
    if (!(v > 0 && v <= 60) || ((v === 5 || v === 10) && inSignalRange(t, a))) continue   // „0-10 V" ist ein Signalbereich, „0-24 V" nicht
    if (/(?:±|\+\s*\/\s*-)\s*$/.test(t.slice(Math.max(0, a - 6), a))) continue   // „±12 V": symmetrisch, steht unter „fehlt im Baukasten"
    // Bereich („12-24 V", „9 bis 36 V", „12 V bis 24 V"): eine Angabe – die untere Grenze zählt nicht für sich
    // „12/24 V", „12 oder 24 V" (ab 6 V): Die Platine soll mit beidem laufen – ebenfalls ein Bereich
    const up = /^\s*(-|–|bis|to|\.{2,3}|…|\/|oder|or)\s*(\d+(?:[.,]\d+)?)\s*-?\s*v(?:olt)?(?![a-zäöüß])/.exec(t.slice(b, b + 20))
    if (up && v >= (/\/|o/.test(up[1]) && up[1] !== 'to' ? 6 : 2.5) && num(up[2]) > v && num(up[2]) <= 60) continue
    const rg = /(?<![\wäöüß.,])(\d+(?:[.,]\d+)?)\s*(?:v(?:olt)?)?\s*(-|–|bis|to|\.{2,3}|…|\/|oder|or)\s*$/.exec(t.slice(Math.max(0, a - 20), a))
    const lo = rg && num(rg[1]) >= (/\/|o/.test(rg[2]) && rg[2] !== 'to' ? 6 : 2.5) && num(rg[1]) < v ? num(rg[1]) : undefined
    // „24 V ±20 %": die genannte Toleranz statt der üblichen ±10 %
    const tm2 = /^\s*(?:±|\+\s*\/\s*-)\s*(\d+)\s*(?:%|prozent)/.exec(t.slice(b, b + 16)), tol = tm2 && Number(tm2[1]) <= 50 ? Number(tm2[1]) / 100 : undefined
    if (lo !== undefined) a -= rg![0].length
    const ctx = t.slice(Math.max(0, a - 25), b + 25)
    const dp = nearest(t, POWER_CUE, a, b), dm = nearest(tNoAc, MOTOR_CUE, a, b)
    const pre = t.slice(Math.max(0, a - 48), a), post = t.slice(b, b + 24)
    // „Solarpanel 6 V, LiPo-Akku": Die Platine läuft am Akku, das Panel lädt ihn
    if ((/solar[a-zäöü]*\s+(?:mit\s+)?$/.test(pre) || /^\s*-?\s*solar/.test(post)) && BATTERY_RE.test(t)) continue
    // „von 12 V", „aus 12 V", „an 12 V", „12 V Eingang", „12 V auf 5 V": der Eingang – zählt wie ein nahes Versorgungs-Stichwort
    // (ein unmittelbar danebenstehendes „Netzteil 24 V" bleibt näher)
    // „9 V DC", „12 V Gleichspannung": eine Versorgungsangabe – außer es ist die Bauart des Verbrauchers („12-V-DC-Motor")
    // „wenn die Batterie unter 11,5 V fällt": eine Schwelle, keine Versorgung
    if (/(?:\bunter|\bunterhalb(?:\s+von)?|\bbelow|\bunder)\s+$/.test(pre) || /^\s*(?:fällt|sinkt|steigt|unterschr\w*|überschr\w*|unterschritten|drops|falls)/.test(post)) continue
    const inCue = /(?:\bvon|\baus|\ban)\s+(?:(?:einem|einer|den|dem|der)\s+)?$/.test(pre) || /^[\s-]*(?:eingang\b|eingangsspannung|steuerspannung|betriebsspannung|versorgungsspannung|input\b)/.test(post) || /(?:steuer|betriebs|eingangs|versorgungs)spannung\s*(?:von\s+|ist\s+|:\s*|=\s*)?$/.test(pre)
      || /^[\s-]*(?:dc\b|gleichspannung|gleichstrom)(?![\s-]*(?:[a-zäöüß]*motor|getriebe|l[üu]fter|pumpe|fan|pump))/.test(post)
      || /^\s*(?:auf|nach|to)\s+\d+(?:[.,]\d+)?\s*-?\s*v(?:olt)?(?![a-zäöüß])/.test(post)
    // Ausgangsspannung eines Reglers: „5-V-Regler", „5 V Spannungsregler", „von 12 V auf 5 V", „Regler … auf 5 V",
    // „Spannungsregler 5 V", „Step-down-Regler für 5 V", „geregelte 5 V" – eine Schiene, nicht der Eingang und nie die
    // Motorspannung. Andere Spannungen als 3,3 V und 5 V kann kein Regler im Baukasten.
    const outCue = /^[\s-]*(?:(?:fest|längs|schalt|linear|spannungs)?regler|ausgangsspannung|geregelt|stabilisiert)/.test(post) || new RegExp('^' + PSU_FROM).test(t.slice(b, b + 60))
      || (/\bauf\s+$/.test(pre) && (/\d\s*-?\s*v(?:olt)?\s+auf\s+$/.test(pre) || REGULATOR_RE.test(t) || REG_NEAR.test(pre)))
      || (!inCue && (/(?:geregelte\w*|stabilisierte\w*)\s+$/.test(pre) || (REG_BEFORE.test(pre) && !SOURCE_AFTER.test(post))))
    // Motorspannung: das nächste Stichwort ist ein Motor und steht in der Nähe („6-V-Motor", „Motoren mit 9 V") – eine
    // Regler- oder Eingangsangabe ist es nie, außer der Motor hängt ausdrücklich daran („Motoren an 6 V")
    const motorAt = /motor(?:en|s)?\s+(?:an|mit|bei|für)\s+(?:je(?:weils)?\s+)?(?:(?:einem|einer|den|dem|der)\s+)?$/.test(pre)
    // „Motoren mit 6 V je 0,8 A, 12 V": Die Motorspannung steht schon fest, die zweite Angabe in einem eigenen Satzteil ist die Versorgung
    const [ms, me] = clauseOf(t, a, b), second = r.motorVoltage !== undefined && r.motorVoltage !== v && !motorAt && nearest(tNoAc.slice(ms, me), MOTOR_CUE, a - ms, b - ms) < 0
    if (!outCue && !second && dm >= 0 && (motorAt || (!inCue && (dp < 0 || dm < dp) && dm <= MOTOR_NEAR))) { r.motorVoltage = v; known.add('motorVoltage'); continue }
    if (outCue) {
      if (v === 5 || (v >= 3 && v <= 3.6)) { r.rails.push(v === 5 ? 5 : 3.3); known.add('rails'); railsNamed.add(v === 5 ? 5 : 3.3) }
      else outMissing.push(v)
      continue
    }
    if (v >= 3 && v <= 3.6 && lo === undefined && !BATTERY_RE.test(ctx)) { r.rails.push(3.3); railsNamed.add(3.3); continue }
    if (v === 5 && lo === undefined && /ausgang|schiene|rail|output|für|for|servo|ws2812|neopixel/.test(ctx) && !/usb/.test(ctx) && !/(?:netzteil|versorgung|eingang)\s*(?:mit\s+|von\s+)?$/.test(pre) && !/^[\s-]*(?:netzteil|versorgung|eingang)/.test(post)) { r.rails.push(5); known.add('rails'); railsNamed.add(5); continue }
    if (v === 5 && lo === undefined) loose5.push({ at: b, usb: /usb/.test(ctx) || (dp >= 0 && dp <= 4) || inCue || nearest(tl, new RegExp(LOAD_KEY, 'g'), a, b) >= 0 && nearest(tl, new RegExp(LOAD_KEY, 'g'), a, b) <= 20 || BATTERY_RE.test(ctx) })
    // „LED-Streifen 12 V, Netzteil 24 V": Spannung der Last, wenn im selben Satzteil eine Last und keine Versorgung steht
    const [cs, ce] = clauseOf(t, a, b), dl = f.has('load') ? nearest(tl.slice(cs, ce), new RegExp(`${LOAD_KEY}|ausgäng\\w*`, 'g'), a - cs, b - cs) : -1
    if (dl >= 0 && dl <= 24 && lo === undefined && !inCue && !/^\s*(?:mit|für|with|for)\s/.test(post) && nearest(t.slice(cs, ce), POWER_CUE, a - cs, b - cs) < 0) loadVolts.push({ v, at: b })
    const top = lo === undefined && /(?:\bbis(?:\s+zu)?|\bmax\.?|\bmaximal|\bhöchstens|\bup\s+to)\s+$/.test(pre)
    vinCand.push({ v, ...(lo !== undefined ? { lo } : {}), ...(tol ? { tol } : {}), ...(top ? { top } : {}), dp: inCue ? (dp >= 0 ? Math.min(dp, 2) : 2) : dp, battery: BATTERY_RE.test(ctx), at: b })
  }
  const lack = (text: string) => { r.missing = [...new Set([...(r.missing ?? []), text])] }
  if (outMissing.length) lack(outMissingText(outMissing))
  for (const m of t.matchAll(/(?<![\d.,])(\d+(?:[.,]\d+)?)\s*-?\s*kv(?:olt)?(?:ac|dc)?(?![a-zäöüß])/g)) {
    const a = m.index!, b = a + m[0].length, v = kiloVolts(m[1], t.slice(Math.max(0, a - 40), b + 40))
    if (v && v > 60 && !negAfter(t, a, b) && !NEG_NUM.test(t.slice(Math.max(0, a - 30), a)) && !isRated(t, a, b)) overVolt.push(v)
  }
  if (overVolt.length) lack(overVoltText([...new Set(overVolt)]))
  // Korrektur im Satz („12 V, äh nee, doch 24 V"): die verworfene Angabe zählt nicht
  for (let i = vinCand.length - 2; i >= 0; i--) {
    const between = t.slice(vinCand[i].at, vinCand[i + 1].at - 6)
    if (/\b(?:äh|ähm|nee|nein|doch|quatsch|sorry|korrektur|ich meine|i mean|eigentlich|besser gesagt|stimmt nicht)\b/.test(between)) vinCand.splice(i, 1)
  }
  const cued = vinCand.filter(c => c.dp >= 0).sort((x, y) => x.dp - y.dp)
  // ohne Stichwort: eher die Spannung, die nicht bei einer Last steht („Türöffner 12 V, Klemme 24 V")
  const pick = cued[0] ?? vinCand.find(c => !loadVolts.some(x => x.at === c.at)) ?? vinCand[0]
  const vRange = pick?.lo !== undefined ? { lo: pick.lo, hi: pick.v } : undefined
  const vin: number | undefined = pick?.v, vinBattery = pick?.battery ?? false
  // verneint („ohne USB", „ohne Akku mit 230 V") ist keine Quelle
  const usb = present(t.replace(/usb[- ]?(seriell|serial|uart)/g, ''), 'usb')
  const battery = present(t, BATTERY_RE.source)
  // „Akku, laden über USB-C": Die Quelle bleibt der Akku, USB lädt ihn nur
  const usbPower = present(t, 'usb[- ]?c?[- ]?(betrieb|versorg|powered|power|speis|netzteil|stecker-?netzteil|steckernetzteil|' + (battery ? '' : 'lade|') + 'bus-?powered)|powerbank|(versorg\\w*|betrieb\\w*|powered|power(ed)?|speisung|strom)\\s+(über|via|by|from|aus|per)\\s+usb')
  // Akkupack aus mehreren Zellen in Reihe („2S LiPo", „3 Zellen"): Gleichspannung n × 3,7 V, voll n × 4,2 V. „2 s" ist eine Zeit.
  const pack = seriesCells(raw), cells = pack.n, src = sourceRange(t, vin, cells)
  // Mignon- und Micro-Zellen (1,5 V, leer 0,9 V, frisch 1,6 V): keine Li-Ion-Zelle, dürfen nie an den Laderegler
  const aa = new RegExp(`(?:(?:^|[^\\w.,])${NUM}\\s*(?:x\\s*|stück\\s+)?)?(?<![a-z])(?:aaa?|mignon|micro|baby|mono|alkaline?)[- ]?(?:batterie\\w*|zelle\\w*|akku\\w*|cells?|batter(?:y|ies))`).exec(t)
  if (battery && aa && !vRange && !(vin !== undefined && vin > 4.5)) {
    const n = aa[1] ? toNum(aa[1]) : 0
    if (n >= 1) { r.power = { source: 'dc', vMin: r1(n * 0.9), vMax: r1(n * 1.6) }; known.add('power') }
  }
  else if (src && !vRange && battery) { r.power = { source: 'dc', ...src }; known.add('power'); if (LEAD.test(t) && !(vin !== undefined && vin >= 4 && vin % 2 === 0)) known.add('guess:lead') }
  else if (cells >= 2) {
    r.power = range('dc', r1(cells * 3.7), true); known.add('power')
    // „2 Zellen" ohne „in Reihe" oder „parallel": Steht die Packspannung nicht da, wird gefragt
    if (pack.ask && !(vin !== undefined && vin > 4.5)) known.add('ask:cells:' + cells)
  }
  else if (cells === 1 && !usbPower && !(vin !== undefined && vin > 4.5)) { r.power = range('battery', 3.7); known.add('power') }
  // ausdrücklich „über USB versorgt": andere Spannungen im Satz gehören dann zu Lasten mit eigener Versorgung
  else if (usbPower && !/netzteil|klemme|terminal|dc[- ]?buchse|hutschiene/.test(t.replace(/usb[- ]?(?:stecker-?)?netzteil\w*|steckernetzteil/g, ''))) { r.power = range('usb', 5); known.add('power') }
  else if (vin !== undefined) {
    // „9 V Akku" ist kein Li-Ion-Einzelzelle, sondern eine Quelle wie ein Netzteil (Klemme), nur mit größerem Bereich
    if (vRange) r.power = { source: 'dc', vMin: r1(vRange.lo), vMax: r1(vRange.hi) }   // „12-24 V": der genannte Bereich gilt, ohne Zuschlag
    else if (src) r.power = { source: 'dc', ...src }
    else if (pick.tol) r.power = { source: 'dc', vMin: r1(vin * (1 - pick.tol)), vMax: r1(vin * (1 + pick.tol)) }
    else if (battery && vin <= 4.5) r.power = range('battery', vin)
    else if (usb && vin <= 5.5 && !/netzteil|supply|klemme|terminal|dc[- ]?buchse|hutschiene/.test(t)) r.power = range('usb', 5)
    else r.power = range('dc', vin, vinBattery || (battery && !/netzteil|supply/.test(t)))
    // „Eingang bis 30 V" nennt nur die obere Grenze – die untere entscheidet über den Regler, also nachfragen
    // „Sirene 12 V und Akkupufferung": 12 V gehören der Last, über den Akku steht nichts da – fragen
    const [ps, pe] = clauseOf(t, pick.at, pick.at), loadOnly = battery && loadVolts.some(x => x.at === pick.at) && !BATTERY_RE.test(t.slice(ps, pe))
    if (pick.top && !vRange && pick.dp >= 0 && r.power.source === 'dc') known.add('ask:vmin:' + vin); else if (!loadOnly) known.add('power')
  // „ESP32 5 V, WS2812B Streifen": Die einzige genannte Spannung ist die der LEDs und damit die des Netzteils
  } else if (pixels && !battery && !usb && !usbPower && [...t.matchAll(/(?<!\d|\d[.,])(\d+(?:[.,]\d+)?)\s*-?\s*v(?:olt)?(?![a-zäöüß])/g)].map(m => m[1]).join().replace(/,?3[.,]3/g, '').split(',').filter(Boolean).every((x, _i, l) => x === '5' && l.length > 0) && /(?<!\d|\d[.,])5\s*-?\s*v/.test(t)) { r.power = range('dc', 5); known.add('power')
  } else if (battery) { r.power = range('battery', 3.7); known.add('power') }   // welcher Akku gemeint ist, fragt akku.art (questions.ts)
  else if (usbPower || usb) { r.power = range('usb', 5); known.add('power') }
  if (wishesLfp(t) && r.power.source === 'battery') lack(LFP_TEXT)
  // Last mit anderer Spannung als der Eingang: merken, die Prüfung sagt es offen (die Lastklemmen führen die Eingangsspannung)
  const lv = loadVolts.find(x => x.at !== pick?.at || known.has('power') && r.power.source !== 'battery' && (x.v < r.power.vMin * 0.9 || x.v > r.power.vMax * 1.1))
  if (lv) { r.loadVoltage = lv.v; known.add('loadVoltage') }
  if (/\b5\s*v\b/.test(t) && /(5\s*v)[^.]{0,15}(ausgang|schiene|rail|output)/.test(t)) { r.rails.push(5); known.add('rails'); railsNamed.add(5) }
  // 5 V, die neben einem höheren Eingang stehen und zu nichts gehören (kein Eingang, keine Last, kein USB): Das kann eine
  // gewünschte 5-V-Versorgung sein – nicht still verwerfen und nicht still bauen, sondern fragen
  if (!r.rails.includes(5) && known.has('power') && r.power.source !== 'usb' && r.power.vMin > LIMITS.ldoDirectMax && loose5.some(c => !c.usb && c.at !== pick?.at)) known.add('ask:rail5')

  // Wechselspannung am Eingang („24 V AC", „Trafo 12 V", „Wechselspannung"): kein Gleichrichter im Baukasten – der Plan hält an
  // und fragt nach. Netzspannung (230 V) hat ihren eigenen Satz unter „fehlt im Baukasten".
  const acV = /(\d+(?:[.,]\d+)?)\s*-?\s*v(?:olt)?\s*(?:ac\b|~|wechsel\w*)|(\d+(?:[.,]\d+)?)\s*-?\s*vac\b/.exec(t)
  if (acV || present(t, 'wechselspannung\\w*|wechselstrom\\w*|\\b(?:klingel|halogen|ring|netz)?trafo\\w*|transformator\\w*')) {
    const v = acV ? num(acV[1] ?? acV[2]) : NaN
    if (!(v > 60)) { r.acInput = v > 0 ? v : 0; known.add('acInput') }
  }

  // Platine, Lagen, Stückzahl
  const size = boardSize(t)
  if (size === 'case') known.add('ask:board')
  else if (size) { r.board = { ...r.board, ...size }; known.add('board') }
  const holes = holesInText(t)
  if (holes) r.board = { ...r.board, holes }
  const lay = /(?<![\d.,a-zäöüß])(\d{1,2}|ein|zwei|vier|sechs|acht|one|two|four|six|eight)[- ]?(?:lagen|lagig\w*|layers?|lagen-)(?![a-zäöüß])/.exec(t), layN = lay ? Number(lay[1]) || WORDS[lay[1]] : /(?:doppel|zwei|beid)seitige?\w*\s+(?:platine|leiterplatte|board|pcb)|double[- ]sided/.test(t) ? 2 : 0
  if (layN === 2 || layN === 4) { r.board = { ...r.board, layers: layN }; known.add('board') }
  else if (layN) lack(`${layN} Lage${layN === 1 ? '' : 'n'}: Der Entwurf baut Platinen mit 2 oder 4 Lagen.`)
  // Stückzahl der Platinen – „4 Stück Relais", „Relais (4 Stück)" zählen Bauteile
  const qty = /(?:stückzahl|losgröße|auflage|quantity|\bqty)\s*(?:von|of|ist|:|=)?\s*(\d+)/.exec(t) ?? [...t.matchAll(new RegExp(`(?:^|[^\\w.,])${NUM}\\s*(?:stück|stk\\.?|pcs|pieces|platinen|leiterplatten|boards|exemplare)(?![a-zäöüß])`, 'g'))]
    .find(m => toNum(m[1]) > 1 - +/^\d/.test(m[1]) && !new RegExp(`^\\s+(?:[a-zäöüß-]+\\s+)?(?:${COUNTED_PART})`).test(t.slice(m.index! + m[0].length, m.index! + m[0].length + 40)) && !new RegExp(`(?:${COUNTED_PART}|ws28\\d\\d|sk68\\d\\d|led|streifen|neopixel)[a-z0-9äöüß]*\\s*\\(?$`).test(t.slice(Math.max(0, m.index! - 24), m.index! + 1)))
  if (qty) { r.qty = clamp(toNum(qty[1]), 1, 10000); known.add('qty') }

  // Ergänzungen, die der Nutzer ausdrücklich nennt (sonst schlägt der Entwurf sie vor)
  const x = new Set<Extra>()
  // „CAN mit Busschutz", „RS485 mit TVS am Bus": Schutz der Busleitungen, nicht des Eingangs
  const BUS_TVS = '(?:bus-?schutz\\w*|(?:tvs|esd|überspannung\\w*)[-\\s]*(?:schutz|dioden?)?\\s+(?:am|an|für|auf)\\s+(?:den\\s+|dem\\s+)?(?:can-?|rs-?485-?)?bus\\w*)', tNoBus = t.replace(new RegExp(BUS_TVS, 'g'), ' ')
  if (present(t, BUS_TVS) && (f.has('can') || f.has('rs485'))) x.add('busprotect')
  if (present(tNoBus, 'überspannungs\\w*|überspannung|eingangsschutz|\\btvs\\b|suppressor|surge|transienten\\w*|sicherung|polyfuse|\\bptc\\b|\\bfuse\\b')) x.add('protect')
  if (present(t, 'spannung\\w*\\s+(?:messen|überwachen|überwachung|erfassen|messung)|(?:\\bmisst|\\bmessen|\\bmesse|\\bmiss|überwach\\w*|erfass\\w*|monitor\\w*)\\s+(?:[\\wäöüß-]+\\s+){0,3}[a-zäöüß-]*spannung\\w*|spannungsmess\\w*|spannungsüberwach\\w*|akku-?stand\\w*|akkuspannung\\s+messen|batteriestand\\w*|ladezustand|unterspannungs\\w*|battery\\s+(?:level|monitor\\w*)|voltage\\s+(?:monitor\\w*|sens\\w*|measure\\w*)')) x.add('vsense')
  if (present(t, PWRLED_RE.source)) x.add('pwrled')
  // Taster für die Bedienung – nicht die BOOT-/RESET-Taster, die zum ESP32 gehören („Bootloader-Taster", „Taster für den
  // Reset"); „Taste", „Tasten", „Drucktaste", „Knöpfe", „Druckknöpfe" zählen mit, eine „Knopfzelle" nicht
  const noBoot = (s: string) => s
    .replace(/\b(?:(?:boot(?:loader)?|reset|rst|flash|download|programmier\w*)[- ]?|en-)(?:tast|kn[oö]pf|button)\w*/g, ' ')
    .replace(/\b(?:tast\w*|kn[oö]pf\w*|buttons?)\s+(?:für|for|zum)\s+(?:den\s+|das\s+|the\s+)?(?:boot\w*|reset\w*|flash\w*|download\w*|programmier\w*)/g, ' ')
  if (present(noBoot(t), '(?:druck)?taster\\b|tastern\\b|(?:\\b|druck)tasten?\\b|(?:\\b|druck)kn[oö]pf(?!zell)\\w*|\\bbuttons?\\b|push-?buttons?')) {
    x.add('button')
    const n = countBefore(noBoot(tc), '(?:druck)?taster|tastern|(?:druck)?tasten?\\b|(?:druck)?kn[oö]pf(?!zell)\\w*|buttons?')
    if (n) { r.counts.button = Math.min(n, BUTTON_MAX); known.add('counts.button') }
    // mehr gewünscht, als der Baustein hergibt: nicht still kappen – der Plan hält an, der Nutzer entscheidet
    if (n && n > BUTTON_MAX) r.missing = [...(r.missing ?? []), countCapText(n, 'Taster', BUTTON_MAX)]
  }
  // Frequenz messen – nicht „Taktfrequenz 240 MHz", „CPU-Takt", „PWM-Frequenz" oder ein „Frequenzumrichter"
  if (present(t.replace(NOT_MEASURED_FREQ, ' ').replace(/(?:einstell|regel|steuer|stell)\w*[^.;,]{0,20}drehzahl\w*/g, ' '), 'frequenz\\w*|frequency|signaleingang|signal-?eingang|drehzahl\\w*(?![^.;]{0,40}(?:\\bpoti|potentiom|potenziom|dreh(?:knopf|regler)|regler|einstell|regel|steuer|handy|\\bnach\\s|per\\s|vorgeb))|\\btacho\\w*|impulszähl\\w*|pulse?\\s+counter|pulszähl\\w*')) x.add('signal')
  // „Verstärker" ohne Audio-Zusammenhang (der steht unter MISSING): Vorverstärker für kleine Signale. Ein „LNA" oder
  // „HF-Verstärker" bei HF ist diese Stufe nicht (sie reicht nur bis einige MHz) – der Vorschlag nennt dann den HF-Verstärker
  const tAmp = hfContext(t) ? t.replace(LNA_WORDS, ' ') : t
  if (present(tAmp, 'vorverstärk\\w*|preamp\\w*|\\blna\\b|schwache\\s+signale|kleine\\s+signale|(?<![a-zäöüß])verstärker\\w*|amplifier') && !miss.some(m => m.startsWith('Audio'))) x.add('preamp')
  if (present(t, '\\bsma\\b|\\bbnc\\b|koax\\w*|coax\\w*')) x.add('sma')
  const IN_KEY = 'optokoppler\\w*|digital-?eingäng\\w*|digitaleingäng\\w*|schalteingäng\\w*|sps-?eingäng\\w*|(?:24|12)\\s*-?\\s*v\\s*-?\\s*eingäng\\w*|(?<!analog-?)eingäng(?:e|en)\\b|endschalter\\w*|näherungsschalter\\w*|initiatoren|digital\\s+inputs?|\\binputs\\b'
  // „Zündung soll erkannt werden": ein Eingang für das geschaltete Bordnetz
  const ign = present(t, 'zündung\\w*|\\bklemme\\s?15\\b|\\bkl\\.?\\s?15\\b') ? 1 : 0
  // analoge Eingänge (0–10 V, 4–20 mA) sind keine Optokoppler-Eingänge – sie stehen unter „fehlt im Baukasten"
  const ti = t.replace(ANALOG_IN, ' '), tci = tc.replace(ANALOG_IN, ' ')
  if (present(ti, IN_KEY)) {
    x.add('inputs')
    if (/\bsps\b|(?:12|24)\s*-?\s*v(?:olt)?[\s-]*(?:digital)?eing|eingäng\w*\s+(?:für\s+|mit\s+)?(?:12|24)\s*-?\s*v|optokoppler|galvanisch|näherungs|initiator|lichtschrank/.test(ti)) { r.inputKind = 'signal'; known.add('inputKind') }
    else if (/trocken\w*\s+(?:kontakt|eingäng)|potential?freie?\w*\s+(?:kontakt|eingäng|endschalter)|reed/.test(ti)) { r.inputKind = 'dry'; known.add('inputKind') }
    const base = countBefore(tci, IN_KEY), free = spare(tci, 'ein'), n = base && base !== free ? base + free : base
    if (n) { r.counts.input = Math.min(n, INPUT_MAX); known.add('counts.input') }
    if (n && n > INPUT_MAX) r.missing = [...(r.missing ?? []), countCapText(n, 'Eingänge', INPUT_MAX)]
  }
  // einzelne Meldekontakte („Schwimmerschalter", „Reedkontakt an der Tür"): je ein trockener Eingang
  const DRY = 'schwimmer(?:schalter)?s?\\b|reed\\w*|magnetkontakt\\w*|(?:tür|fenster)kontakt\\w*'
  // „Türkontakt, Fensterkontakt und 2 Endschalter": verschiedene, aneinandergereihte Kontakte zählen einzeln
  const dryItems = [...tc.matchAll(new RegExp(DRY, 'g'))].filter((m, i, l) => !i || m[0] !== l[i - 1][0] && /^\s*(?:,|und|sowie|plus|&)[^.;,]{0,20}$/.test(tc.slice(l[i - 1].index! + l[i - 1][0].length, m.index!)))
  if (present(t, DRY)) { const n = dryItems.reduce((s, m) => s + (countBefore(tc.slice(Math.max(0, m.index! - 24), m.index! + m[0].length), `${escRe(m[0])}(?![a-zäöüß])`) || 1), 0); r.counts.input = Math.min(INPUT_MAX, (x.has('inputs') && !/eingäng/.test(t) ? r.counts.input ?? 0 : 0) + n); if (/eingäng/.test(t) && x.has('inputs')) r.counts.input = Math.max(r.counts.input, countBefore(tci, IN_KEY) || 1); x.add('inputs'); r.inputKind ??= 'dry'; known.add('counts.input'); known.add('inputKind') }
  if (ign) { r.counts.input = Math.min(INPUT_MAX, (x.has('inputs') ? r.counts.input ?? 1 : 0) + 1); x.add('inputs'); r.inputKind ??= 'signal'; known.add('counts.input'); known.add('inputKind') }
  // Analogeingang, NTC, Lüfter, Drehgeber, Schrittmotor, Not-Aus (io.ts)
  for (const id of io.extras) x.add(id)
  Object.assign(r.counts, io.counts); for (const k of io.known) known.add(k)
  for (const [id, n] of io.over) lack(countCapText(n, IO_NAMES[id][1], IO_MAX[id]))
  if (io.anaRange) r.anaRange = io.anaRange
  if (io.ntcR) r.ntcR = io.ntcR
  if (io.stepperType) r.stepperType = io.stepperType
  if (io.stepperCurrent) r.stepperCurrent = io.stepperCurrent
  if (x.has('ana_in') && !r.anaRange) { const m = /(?:signal\w*|analog\w*|sensor\w*|poti\w*)[^.;,]{0,30}\bbis\s+(5|10)\s*-?\s*v(?![a-zäöüß])/.exec(t0); if (m) { r.anaRange = Number(m[1]) as AnaRange; known.add('anaRange') } }
  if (x.has('stepper') && !r.stepperCurrent) { const m = /(?<!\d|\d[.,])(\d+(?:[.,]\d+)?)\s*(m?)a\s*(?:pro|je|\/)\s*(?:phase|strang|spule)/.exec(t0); if (m) { r.stepperCurrent = r2(num(m[1]) / (m[2] ? 1000 : 1)); known.add('stepperCurrent') } }
  if (x.has('ntc_in')) { const p = ntcIn(t0); if (p.ohm) r.ntcOhm = p.ohm; if (p.beta) r.ntcBeta = p.beta }
  // Sensoren, Anzeige, Speicherkarte und LED-Streifen aus dem Baukasten
  for (const [k, re] of BUILT) if (present(t, re)) x.add(k)
  if (pixels) x.add('pixel')
  if (x.has('sd') && !sdFits(r.mcu)) { x.delete('sd'); if (r.mcu !== NO_MCU) lack(`SD-Karte: Am ${controllerShort(r.mcu)} liegen die SPI-Pins fest und sind schon belegt – der Kartenhalter geht mit ESP32 oder Raspberry Pi Pico.`) }
  if (x.has('pixel')) {
    const m = /(?<![\wäöüß.,])(\d{1,4})\s*(?:x\s*|×\s*|stück\s*)?(?:adressierbare\w*\s+|digitale\w*\s+)?(?:rgbw?-?\s*)?(?:leds?\b|(?:ws28\d\d\w?|sk68\d\d\w?|neopixel\w*)(?![\s-]*(?:led[\s-]*)?(?:streifen|strip|band|bänder|str[aä]ng|ring|matri|panel|kette)))/.exec(tc.replace(/(?<![a-zäöüß])(?:zwei|drei|vier|fünf|sechs|acht|zehn|zwölf)(?=\s)/g, w => String(DIGIT[w]))) ?? /(?:ws28\d\d\w?|sk68\d\d\w?|neopixel\w*)[^,;.\d]{0,20}?(\d{1,4})\s*(?:stück|leds?\b|pixel)/.exec(t)
    const strip = stripIn(t), outs = stripOuts(t), grid = /(?<![\w.,])(\d{1,2})\s*[x×]\s*(\d{1,2})(?!\s*(?:mm|cm|\d|[x×]))/.exec(t)
    if (strip?.lens && !outs) { r.counts.strip = strip.strips; known.add('counts.strip') }
    if (outs) {
      r.counts.strip = outs.n; known.add('counts.strip')
      if (outs.n > STRIP_MAX) lack(countCapText(outs.n, 'LED-Streifen', STRIP_MAX))
    }
    if (outs?.total && !strip) { r.counts.pixel = Math.min(outs.total, 5000); known.add('counts.pixel') }
    else if (outs?.per && !strip) { r.counts.pixel = Math.min(outs.per * outs.n, 5000); known.add('counts.pixel') }
    else if (strip) { if (strip.total) { r.counts.pixel = Math.min(strip.total, 5000); known.add('counts.pixel') } else delete r.counts.pixel }
    // „Matrix 8x32"
    else if (/matri|panel/.test(t) && grid) { r.counts.pixel = Math.min(Number(grid[1]) * Number(grid[2]) * (outs?.n ?? 1), 5000); known.add('counts.pixel') }
    else if (m && +m[1] > 0) { r.counts.pixel = Math.min(+m[1], 5000); known.add('counts.pixel') }
    // „WS2812B-Streifen, 5 A": Ein einzelner Strom ohne Last, Motor oder Netzteil davor ist der des Streifens
    const amps = f.has('load') || f.has('motor') || x.has('isense') ? [] : [...t.matchAll(/(?<![\d.,])(\d+(?:[.,]\d+)?)\s*-?\s*(m?)a(?:mp\w*)?(?![a-zäöüß])/g)].filter(m => !/(?:sicherung\w*|ladestrom|netzteil)[^,;.]{0,12}$/.test(t.slice(Math.max(0, m.index! - 24), m.index)) && !/^\s*-?\s*(?:netzteil|versorgung|sicherung)/.test(t.slice(m.index! + m[0].length)))
    // „2 Streifen, je 3 A" sind zusammen 6 A
    if (amps.length === 1) { const a = amps[0], each = outs && (AMP_PER_BEFORE.test(t.slice(Math.max(0, a.index! - 44), a.index)) || /^\s*(?:je|pro|per)\s/.test(t.slice(a.index! + a[0].length))) ? outs.n : 1; r.pixelCurrent = r2(num(a[1]) / (a[2] ? 1000 : 1) * each); known.add('pixelCurrent') }
  }
  if (wantsClimate(t) && !x.has('ntc_in') && !x.has('ana_in')) x.add('env')
  // Propeller laufen nur in einer Richtung
  if (r.counts.motor && /drohne|\bdrone|copter|propeller/.test(t)) r.motorDrive = 'single'
  if (x.size) { r.extras = [...x]; known.add('extras') }
  // mehr LEDs oder Lasten, als der Entwurf setzt: nicht still kürzen – der Plan hält an
  for (const [k, what] of [['led', 'Status-LEDs'], ['load', 'Lastausgänge']] as const) if (r.counts[k] > COUNT_MAX) { lack(countCapText(r.counts[k], what, COUNT_MAX)); r.counts[k] = COUNT_MAX }

  // Reine Versorgungsplatine („5-V-Spannungsregler von 12 V"): kein Mikrocontroller, solange nichts ihn braucht und der
  // Text keinen nennt – Sicherung, TVS und Betriebs-LED brauchen keinen. 3,3 V gibt es dann nur, wenn sie verlangt sind
  // (oder etwas an ihnen hängt, siehe normalize); nennt der Auftrag gar keine Ausgangsspannung, fragt openQuestions danach.
  const regulator = REGULATOR_RE.test(t) || new RegExp('v(?:olt)?' + PSU_FROM).test(t) || /(?:aus|von)\s+\d+(?:[.,]\d+)?\s*-?\s*v(?:olt)?\s+(?:mach\w*|erzeug\w*|wird|werden)\s+\d+(?:[.,]\d+)?\s*-?\s*v(?:olt)?(?![a-zäöüß])/.test(t) || /\d\s*-?\s*v(?:olt)?\s*(?:auf|zu|nach|to|->|→)\s*\d+(?:[.,]\d+)?\s*-?\s*v(?:olt)?(?![a-zäöüß])/.test(t)
  // Strom der Schiene: „auf 5 V, 3 A", „5-V-Ausgang mit 2 A" – nicht der Strom einer Last oder des Netzteils
  const rail = /(?:auf\s+|ausgang\w*\s+(?:von\s+|mit\s+)?|liefert\s+|geregelte?\w*\s+)(?:5|3[.,]3)\s*-?\s*v(?:olt)?[\s,/(]*(?:mit|bei|bis(?:\s+zu)?|und|max\.?)?\s*(\d+(?:[.,]\d+)?)\s*(m?)a(?![a-zäöüß])|(?:^|[^\d.,])(?:5|3[.,]3)\s*-?\s*v(?:olt)?[\s-]*(?:ausgang|schiene|regler|versorgung)\w*[\s,(]*(?:mit|bei|für|bis(?:\s+zu)?)?\s*(\d+(?:[.,]\d+)?)\s*(m?)a(?![a-zäöüß])/.exec(t)
  if (rail && r.rails.some(v => v === 5 || v === 3.3)) { r.railCurrent = r2(num(rail[1] ?? rail[3]) / ((rail[2] ?? rail[4]) ? 1000 : 1)); known.add('railCurrent') }
  // „5-V-Regler von 12 V, 1 A": Hängt sonst nichts an der Platine, ist ein einzelner Strom der des Ausgangs
  if (regulator && !x.has('pixel') && !known.has('railCurrent') && !f.has('load') && !f.has('motor')) {
    const amps = [...t.matchAll(/(?<![\d.,])(\d+(?:[.,]\d+)?)\s*-?\s*(m?)a(?:mp\w*)?(?![a-zäöüß])/g)].filter(m => !/(?:netzteil|eingang\w*|versorgung\w*|sicherung\w*|ladestrom)[^,;.]{0,12}$/.test(t.slice(Math.max(0, m.index! - 24), m.index)))
    if (amps.length === 1) { r.railCurrent = r2(num(amps[0][1]) / (amps[0][2] ? 1000 : 1)); known.add('railCurrent') }
  }
  // „Strommessung bis 10 A": Der Strom gilt für den ganzen Weg von der Klemme bis zur Last – außer er gehört erkennbar zu Ausgang, Motor, Netzteil
  if (x.has('isense')) {
    const amps = [...t.matchAll(/(?<![\d.,])(\d+(?:[.,]\d+)?)\s*-?\s*(m?)a(?:mp\w*)?(?![a-zäöüß])/g)]
    const near = amps.filter(m => new RegExp(`(?:${ISENSE_KEY})[^;.]{0,30}$`).test(t.slice(Math.max(0, m.index! - 60), m.index)) && !/(?:ausg\w*|last\w*|motor\w*|relais|netzteil|sicherung)[^;.]{0,20}$/.test(t.slice(Math.max(0, m.index! - 24), m.index)))
    const hit = near.length ? near[0] : amps.length === 1 && !f.has('load') && !f.has('motor') && !known.has('railCurrent') ? amps[0] : undefined
    if (hit) { r.senseCurrent = r2(num(hit[1]) / (hit[2] ? 1000 : 1)); known.add('senseCurrent') }
  }
  const toControl = [...f].some(k => k === 'wifi' || NEEDS_MCU.includes(k)) || [...x].some(k => MCU_EXTRAS.includes(k))
  if (regulator) known.add('regulator')
  for (const v of railsNamed) known.add('rail:' + v)
  if (outMissing.length) known.add('rail:other')
  if (regulator && !toControl && !known.has('mcu')) { r.mcu = 'none'; known.add('mcu') }
  // auch bei ausdrücklichem „ohne Mikrocontroller": die Vorgabe 3,3 V gilt für eine Versorgungsplatine nicht
  if (regulator && r.mcu === 'none' && (railsNamed.size || outMissing.length)) r.rails = [...railsNamed]
  r.features = [...f]
  if (f.size || known.has('mcu')) known.add('features')
  // ausdrücklich nicht gewünscht: das Modell darf es nicht wieder hinzufügen
  const NEG_KEYS: [Feature, string][] = [['wifi', WLAN + '|bluetooth|funk(?!tion)'], ['can', '\\bcan\\b'], ['rs485', 'rs-?485|modbus'], ['i2c', 'i2c|i²c'], ['motor', 'motor'], ['led', '\\bleds?\\b|status-?led'], ['load', 'relais|relay|ventil|pumpe|l[üu]fter'], ['usb-serial', 'usb[- ]?(?:seriell|serial|uart)'], ['lipo', 'akku|li-?ion|lipo|laden']]
  // „ohne Betriebs-LED" verneint nicht die Status-LEDs: dafür der Text ohne Betriebs-LED und LED-Streifen
  for (const [k, re] of NEG_KEYS) if (!f.has(k) && negated(k === 'led' ? leds : t, re)) known.add('not:' + k)
  return { req: normalize(r), known: [...known] }
}

// ---------- Nachfragen ----------

export const POWER_OPTIONS = ['USB-C (5 V)', 'Netzteil 12 V', 'Netzteil 24 V', 'Akku (Li-Ion)']
/** Motorstrom samt Bedeutung (dauernd, Anlauf) übernehmen */
export function takeMotorAmps(to: Requirements, from: Requirements): void {
  for (const k of ['motorCurrent', 'motorRun', 'motorPeak'] as const) if (from[k] === undefined) delete to[k]; else to[k] = from[k]
}
const inDrv = (lo: number, hi: number) => (lo >= LIMITS.drv8833[0] && hi <= LIMITS.drv8833[1]) || (lo >= DRV8871.v[0] && hi <= LIMITS.motorVmax)

/** Alle offenen Pflichtentscheidungen. Wie viele auf einmal gefragt werden, entscheidet der Ablauf (questions.ts) – hier fällt keine still weg. */
export function openQuestions(req: Requirements, known: string[]): Question[] {
  const k = new Set(known), q: Question[] = []
  const top = Number(known.find(x => x.startsWith('ask:vmin:'))?.slice(9) ?? 0)
  if (!k.has('power') && top > 6) q.push({ field: 'power', question: `Im Auftrag steht für den Eingang nur die obere Grenze (${de1(top)} V). Welcher Bereich liegt an?`, options: [...[6, 9, 12, 18].filter(v => v < top * 0.8).slice(-3).map(v => `${v} bis ${de1(top)} V`), `${de1(r1(top * 0.9))} bis ${de1(top)} V`] })
  else if (!k.has('power')) q.push({ field: 'power', question: 'Wie wird die Platine versorgt?', options: [...POWER_OPTIONS] })
  if (req.acInput !== undefined && !k.has('acSupply')) q.push(acQuestion(req))
  const avail = availableControllers()
  if (k.has('ask:pico2') && !k.has('mcu'))
    q.push({ field: 'mcu', question: 'Im Auftrag steht „Pico 2" direkt vor einem Bauteil. Ist der Raspberry Pi Pico 2 (RP2350) gemeint oder ein Raspberry Pi Pico und zwei Stück davon?', options: ['Raspberry Pi Pico', 'Raspberry Pi Pico W', 'Raspberry Pi Pico 2'] })
  // Mikrocontroller: Nennt der Text keinen, wird gefragt – er kommt nicht mehr still dazu. Zur Wahl steht, wofür es einen
  // Baustein gibt (Katalog); die Antwort darf auch ein anderer Controller sein – den meldet der Ablauf dann ehrlich.
  else if (!k.has('mcu'))
    q.push({
      field: 'mcu',
      question: avail.length === 1 ? `Soll ein Mikrocontroller (${avail[0].short}${avail[0].radio ? ' mit ' + avail[0].radio.replace(' LE', '') : ''}) die Funktionen steuern?` : 'Soll ein Mikrocontroller die Funktionen steuern, und welcher?',
      options: [...avail.map(c => `Ja, ${c.short}`), 'Nein, ohne Mikrocontroller']
    })
  // Der Auftrag nennt einen Controller, für den es (noch) keinen Baustein gibt: einmal mit den echten Alternativen fragen.
  // Bleibt der Nutzer dabei, hält die Prüfung den Plan an (checkRequirements) – gebaut wird nie still etwas anderes.
  else if (req.mcu !== NO_MCU && !isAvailable(req.mcu) && !k.has('mcuAlt'))
    q.push({
      field: 'mcuAlt',
      question: `Für den gewünschten Mikrocontroller ${controllerShort(req.mcu)} gibt es im Baukasten noch keinen Baustein. Womit soll ich stattdessen bauen?`,
      options: [...replacements(req.mcu).map(c => `${c.short} stattdessen`), 'Ohne Mikrocontroller', `Bei ${controllerShort(req.mcu)} bleiben (nicht baubar)`]
    })
  // Versorgungsplatine ohne genannte Ausgangsspannung („Spannungsregler von 12 V"): fragen, statt still 3,3 V zu bauen
  if (req.mcu === 'none' && k.has('mcu') && k.has('regulator') && !k.has('vout') && !k.has('rails') && !known.some(x => x.startsWith('rail:')))
    q.push({ field: 'vout', question: 'Welche Ausgangsspannung soll der Regler liefern?', options: ['5 V', '3,3 V', '5 V und 3,3 V'] })
  // 5 V stehen im Auftrag, gehören aber erkennbar zu nichts: eigene 5-V-Versorgung gewünscht?
  if (k.has('ask:rail5') && !k.has('rail5') && !k.has('rails') && !req.rails.includes(5))
    q.push({ field: 'rail5', question: 'Im Auftrag stehen auch 5 V. Soll die Platine eine eigene 5-V-Versorgung (Schaltregler) bereitstellen?', options: ['Ja, 5 V bereitstellen', 'Nein, nicht nötig'] })
  // Lauflicht/Blinklicht ohne Zahl: die Anzahl der LEDs steht nicht im Auftrag
  if (req.features.includes('led') && k.has('ask:counts.led') && !k.has('counts.led') && !k.has('counts'))
    q.push({ field: 'counts.led', question: 'Wie viele LEDs soll die Anzeige (Lauflicht, Blinklicht) haben?', options: ['1', '4', '8', '10'] })
  else if (req.features.includes('led') && k.has('ask:leds') && !k.has('counts.led') && !k.has('counts'))
    q.push({ field: 'counts.led', question: 'Wie viele LEDs sollen auf die Platine? Eine Zahl steht nicht im Auftrag.', options: ['1', '2', '4', '8'] })
  for (const [n, what] of [['load', 'Lastausgänge (Relais, Ventile, Lampen …)'], ['motor', 'DC-Motoren']] as const)
    if (req.features.includes(n) && k.has('ask:counts.' + n) && !k.has('counts.' + n) && !k.has('counts'))
      q.push({ field: 'counts.' + n, question: `Wie viele ${what} soll die Platine haben? Der Auftrag lässt die Zahl offen${n === 'load' && req.counts[n] > 1 ? ` (gelesen: ${req.counts[n]})` : ''}.`, options: [...new Set([...(req.counts[n] > 1 ? [String(req.counts[n])] : []), '1', '2', '4', ...(n === 'load' ? ['8'] : [])])].slice(0, 4) })
  // „2 Zellen": in Reihe verdoppelt sich die Spannung, parallel nur die Kapazität
  const nz = Number(known.find(x => x.startsWith('ask:cells:'))?.slice(10) ?? 0)
  if (nz && !k.has('cells')) q.push({ field: 'cells', question: `Sind die ${nz} Akkuzellen in Reihe oder parallel geschaltet?`, options: [`In Reihe (${nz}S, ${de1(nz * 3.7)} V)`, 'Parallel (1S, 3,7 V)'] })
  if (k.has('ask:board') && !k.has('board')) q.push({ field: 'board', question: 'Im Auftrag steht nur das Maß des Gehäuses. Wie groß darf die Platine höchstens sein (Breite × Höhe in mm)?', options: ['50 × 50 mm', '80 × 60 mm', '100 × 80 mm', 'Größe offen lassen'] })
  // Motorspannung nur, wenn der Eingang nicht direkt zum DRV8833 passt (sonst laufen die Motoren aus dem Eingang)
  if (req.features.includes('motor') && !k.has('motorVoltage') && (!k.has('power') || !inDrv(req.power.vMin, req.power.vMax)))
    q.push({ field: 'motorVoltage', question: 'Mit welcher Spannung laufen die Motoren?', options: ['3,7 V (Li-Ion)', '5 V', '6 V', '9 V'] })
  if (req.features.includes('load') && !k.has('loadCurrent'))
    q.push({ field: 'loadCurrent', question: 'Wie viel Strom zieht eine Last (Ventil, Lüfter, LED-Streifen …) höchstens?', options: currentOptions(loadLimit(req) || LIMITS.lowsideA) })
  // Schaltseite der Lastausgänge: Plus schalten ist gewünscht, aber (noch) nicht baubar → einmal die Alternative anbieten;
  // gibt es beide Bausteine und der Auftrag sagt nichts, wird gefragt (mit Erklärung), statt still Minus zu schalten.
  if (req.features.includes('load') && req.switchSide === 'high' && !LOAD_SWITCH.high && !k.has('switchSideAlt'))
    q.push({ field: 'switchSideAlt', question: 'Du willst den Plus schalten (High-Side, P-Kanal-MOSFET; die Lasten hängen an gemeinsamer Masse). Dafür gibt es im Baukasten noch keinen Baustein – vorhanden ist nur der Low-Side-Schalter (N-Kanal-MOSFET schaltet Minus, die Lasten hängen gemeinsam an Plus). Soll ich stattdessen Minus schalten?', options: ['Ja, Minus schalten (Low-Side)', 'Nein, es muss Plus sein (nicht baubar)'] })
  // Relais auf der Platine schaltet man gegen Masse – dafür keine Frage; bei allen anderen Lasten entscheidet der Nutzer
  else if (req.features.includes('load') && req.switchSide === undefined && LOAD_SWITCH.high && !k.has('switchSide') && !(/relais|relay/i.test(req.summary) && !req.pwm))
    q.push({ field: 'switchSide', question: `Auf welcher Seite sollen die Lasten geschaltet werden? Minus schalten (Low-Side, N-Kanal-MOSFET): die Lasten hängen gemeinsam an Plus – wenige Bauteile, bis ${de1(LIMITS.lowsideA)} A je Ausgang. Plus schalten (High-Side, P-Kanal-MOSFET im TO-252): die Lasten hängen an gemeinsamer Masse – mehr Bauteile.`, options: ['Minus schalten (Low-Side)', 'Plus schalten (High-Side)'] })
  return q
}

const de1 = (v: number) => String(Math.round(v * 10) / 10).replace('.', ',')
/** Antwortvorschläge zur Stromfrage: gängige Stufen bis zur Grenze des Lastschalters, die Grenze selbst zuletzt. */
function currentOptions(limit: number): string[] {
  const steps = [0.5, 1, 2, 3, 5, 8].filter(a => a < limit)
  return [...steps.slice(-3), limit].map(a => `bis ${de1(a)} A`)
}
/** Frage zur Wechselspannung (Kleinspannung, Trafo) am Eingang: Auf die Platine kommt nur Gleichspannung aus einem externen Netzteil.
 *  Netzspannung (230 V) hat keine solche Abkürzung – dort muss der Nutzer den Auftrag ändern (Sperre „fehlt im Baukasten"). */
function acQuestion(req: Requirements): Question {
  const v = req.acInput ? `${de1(req.acInput)} V ` : ''
  return {
    field: 'acSupply',
    question: `Im Auftrag steht ${v}Wechselspannung als Versorgung. Gleichrichter und Siebung gibt es im Baukasten nicht – die Platine braucht Gleichspannung. Womit wird sie versorgt?`,
    options: ['Externes Netzteil 12 V DC', 'Externes Netzteil 24 V DC', 'USB-Netzteil 5 V', 'Es ist Gleichspannung (kein Trafo)']
  }
}
/**
 * Rückfrage, mit der sich ein blockierender Befund aus checkRequirements direkt auflösen lässt (Controller ohne Baustein,
 * Plus schalten, zu hoher Laststrom) – mit den echten Alternativen als Antwortvorschlägen. undefined = kein solcher Befund;
 * dann bleibt nur „Anforderung ändern" in Worten.
 */
export function blockQuestion(req: Requirements, text: string): Question | undefined {
  const de = (v: number) => String(v).replace('.', ',')
  if (text.startsWith('Mikrocontroller ') && req.mcu !== NO_MCU && !isAvailable(req.mcu))
    return { field: 'mcuAlt', question: `Für den gewünschten Mikrocontroller ${controllerShort(req.mcu)} gibt es im Baukasten noch keinen Baustein. Womit soll ich stattdessen bauen?`, options: [...replacements(req.mcu).map(c => `${c.short} stattdessen`), 'Ohne Mikrocontroller'] }
  if (text.startsWith('Plus schalten') && req.switchSide === 'high' && !LOAD_SWITCH.high)
    return { field: 'switchSideAlt', question: 'Plus schalten (High-Side, P-Kanal-MOSFET) kann der Baukasten noch nicht – vorhanden ist nur der Low-Side-Schalter (N-Kanal-MOSFET schaltet Minus, die Lasten hängen gemeinsam an Plus). Soll ich stattdessen Minus schalten?', options: ['Ja, Minus schalten (Low-Side)'] }
  const shared = sharedLoadLimit(req), limit = Math.min(loadLimit(req), shared || Infinity)
  if (text.startsWith('Laststrom ') && limit > 0 && (req.loadCurrent ?? 0) > limit)
    return { field: 'loadCurrent', question: `${de(req.loadCurrent!)} A je Ausgang schafft der ${req.switchSide === 'high' ? 'High-Side-Schalter' : 'Low-Side-Schalter'} im Baukasten nicht (höchstens ${de(limit)} A). Mit welchem Strom je Ausgang soll ich bauen?`, options: currentOptions(limit).reverse() }
  if (text.startsWith('Wechselspannung') && req.acInput !== undefined) return acQuestion(req)
  return undefined
}

/** Wert mit Einheit aus einer Antwort, der größte bei mehreren („2 Motoren mit 6 V" → 6, nicht 2); eine nackte Zahl gilt nur allein. */
function measure(t: string, unit: 'v' | 'a' | 'w'): number | undefined {
  const re = { v: /(?<![\d.,])(\d+(?:[.,]\d+)?)\s*-?\s*(m|k)?(?:v|volt)(?![a-zäöüß])/g, a: /(?<![\d.,])(\d+(?:[.,]\d+)?)\s*-?\s*(m|milli)?(?:a|amp(?:ere|s)?)(?![a-zäöüß])/g, w: /(?<![\d.,])(\d+(?:[.,]\d+)?)\s*-?\s*(m|k)?(?:w|watt)(?![a-zäöüß])/g }[unit]
  const vs = [...t.matchAll(re)].map(m => num(m[1]) * (!m[2] ? 1 : m[2] === 'k' ? 1000 : 1e-3))
  if (vs.length) return Math.max(...vs)
  const bare = /^\D*?(\d+(?:[.,]\d+)?)\s*[.!)]*$/.exec(t)
  return bare && unit !== 'w' ? num(bare[1]) : undefined
}
/** Erste Zahl im Text (Komma oder Punkt), sonst undefined. */
const firstNum = (s: string) => { const m = /(\d+(?:[.,]\d+)?)/.exec(s); return m ? num(m[1]) : undefined }

/** Übernimmt eine Antwort – eine der angebotenen Optionen oder freien Text. */
export function applyAnswer(req: Requirements, field: string, answer: string): Requirements {
  return applyAnswerEx(req, field, answer).req
}
/** „keine", „keine Motoren" – aber nicht „keine Ahnung" */
const NO_NUMBER = /^(?:kein(?!\w*\s+(?:ahnung|plan|idee|angabe|zahl|wunsch|vorgabe))|null|nein|none)/
/** Anzahl aus einer Antwort: „drei", „einer", „ein Dutzend"; „ein paar" ist keine (NaN) */
function countAnswer(t: string): number {
  if (/(?<![a-zäöüß])ein\s+(?:dutzend)/.test(t)) return 12
  const m = new RegExp(`(?:^|[^\\w.,])${NUM}(?![.,]\\d)`).exec(t.replace(/(?<![a-zäöüß])ein\s+(?:paar|bisschen|wenig)/g, ' '))
  return m ? toNum(m[1]) : NO_NUMBER.test(t) ? 0 : NaN
}
/** Ergebnis einer Antwort: understood = die Antwort wurde verstanden und übernommen; sonst sagt note ehrlich, warum nicht. */
export interface AnswerResult { req: Requirements; understood: boolean; note?: string }
/**
 * Wie applyAnswer, meldet aber, ob die Antwort verstanden wurde. Nicht verstanden heißt: Die Anforderungen bleiben, wie sie
 * waren, und der Ablauf fragt noch einmal – eine eigene Antwort des Nutzers geht nie still verloren.
 */
export function applyAnswerEx(req: Requirements, field: string, answer: string): AnswerResult {
  const a = answer.trim(), t = a.toLowerCase()
  const r: Requirements = { ...req, power: { ...req.power }, counts: { ...req.counts }, board: { ...req.board }, rails: [...req.rails], features: [...req.features] }
  const v = firstNum(t)
  let understood = true, note: string | undefined
  const fail = (why: string) => { understood = false; note = why }
  /** freier Text zu einem Feld ohne feste Regel: verstanden, wenn der Parser darin etwas sicher erkennt */
  const free = (): AnswerResult => {
    const p = parseRequirements(a), facts = p.known.filter(k => k !== 'name')
    // auch „mit Display" ist verstanden (es fehlt im Baukasten und hält den Plan an), obwohl kein Feld als bekannt gilt
    const got = facts.length > 0 || !!p.req.missing?.length || !!p.req.extras?.length || p.req.features.length > 0
    return got ? { req: normalize(merge(r, a)), understood: true } : { req: normalize(r), understood: false, note: `In „${a.slice(0, 80)}" habe ich keine Angabe erkannt.` }
  }
  if (!a) return { req: normalize(r), understood: false, note: 'Keine Antwort.' }
  switch (field) {
    case 'batterie.art': return applyAnswerEx(req, 'power', answer)
    case 'ntc': { if (v === 10 || v === 100) { r.ntcR = v * 1000 as NtcR; delete r.ntcOhm } else fail('Der NTC-Eingang ist für Fühler mit 10 oder 100 kΩ bei 25 °C ausgelegt.'); break }
    case 'anaRange': { const hi = /(?:-|–|bis)\s*(\d+(?:[.,]\d+)?)/.exec(t)?.[1], x = hi ? Number(hi.replace(',', '.')) : v; if (x === 5 || x === 10) r.anaRange = x; else if (x === 3.3 || x === 3) r.anaRange = 3.3; else fail('Bereiche der Analogeingänge: 0–3,3 V, 0–5 V oder 0–10 V.'); break }
    case 'power': {
      // zuerst mit den Regeln des Auftrags lesen: „2S LiPo", „12-24 V", „18650", „24 V AC", „Bleiakku 12 V"
      const cell = /^(?:18650|21700)$/.test(t), bare = !cell && /^\d+(?:[.,]\d+)?(?:\s*(?:-|–|bis|\/)\s*\d+(?:[.,]\d+)?)?$/.test(t)
      const p = parseRequirements(bare ? `Eingang ${a} V` : /^(?:bis|max|höchstens|up\s+to)/.test(t) ? `Eingang ${a}` : cell ? a + ' Akku' : a)
      // „Batterien": Ohne die Art bekäme die Platine einen Li-Ion-Lader, und Einwegzellen darf man nie laden
      if (vagueCells(t)) { fail('Welche Batterien? Zum Beispiel „6 AA in Reihe", „Autobatterie", „9-V-Block" oder „eine Li-Ion-Zelle".'); break }
      const askN = p.known.find(x => x.startsWith('ask:cells:'))?.slice(10), max = cell ? undefined : measure(t, 'v')
      if (max !== undefined && max > 60) { fail(`${String(max).replace('.', ',')} V sind als Eingang zu viel – der Entwurf baut nur Kleinspannung bis 60 V.`); break }
      if (p.known.some(x => x.startsWith('ask:vmin:'))) { fail(`In „${a.slice(0, 60)}" steht nur die obere Grenze – welche Spannung liegt mindestens an? Zum Beispiel „12 bis 24 V".`); break }
      if (askN) { fail(`${askN} Zellen: in Reihe („${askN}S", ${de1(Number(askN) * 3.7)} V) oder parallel („1S", 3,7 V)?`); break }
      if (p.known.includes('power')) {
        r.power = { ...p.req.power }
        if (p.req.acInput !== undefined) r.acInput = p.req.acInput; else delete r.acInput
        if (p.req.missing?.length) r.missing = [...new Set([...(req.missing ?? []), ...p.req.missing])]
        break
      }
      if (/akku|batter|li-?ion|li-?po|lipo|18650|zelle|cell/.test(t) && (v === undefined || v <= 4.5)) r.power = range('battery', 3.7)
      else if (/usb/.test(t) && (v === undefined || v <= 5.5)) r.power = range('usb', 5)
      else if (v !== undefined && v <= 60) r.power = range('dc', v, /akku|batter/.test(t))
      else if (v !== undefined) fail(`${String(v).replace('.', ',')} V sind als Eingang zu viel – der Entwurf baut nur Kleinspannung bis 60 V.`)
      else return free()
      break
    }
    case 'mcu': case 'mcuAlt': {
      // Reihenfolge: ein unverneint genannter Controller gilt („kein ESP8266, nimm den ESP32-S3" → ESP32-S3), dann
      // „ohne"/„nein", dann eine bloße Zustimmung (Vorgabe aus dem Katalog). Alles andere ist nicht verstanden.
      // Kurzform „Pico" gilt nur hier, als Antwort auf die Controller-Frage (im Auftragstext wäre das Wort zu allgemein);
      // „Pico W" und „Pico 2" erkennt schon der Katalog
      const named = namedController(t) ?? (present(t, '\\bpico\\b') ? 'pico' : undefined), was = req.mcu
      const keep = keepsUnbuildable(t)
      // ausdrücklich ohne Controller – nicht „kein ESP32" (das sagt nur, welcher es nicht sein soll)
      const none = /^(?:nein|no|none)\b|without|ohne\s+(?:mikro-?)?controller|ohne\s+(?:mcu|prozessor|µc)|kein(?:en?)?\s+(?:mikro-?)?(?:controller|prozessor|mcu|µc)|^(?:ohne|keine[nr]?)[\s,.!]*$/.test(t)
      if (keep) { /* bewusst beim nicht baubaren Controller bleiben – die Prüfung hält den Plan an */ }
      else if (named) r.mcu = named
      else if (none) r.mcu = NO_MCU
      else if (/^(?:ohne|kein)/.test(t) || findController(noTarget(t))) fail(`In „${a.slice(0, 60)}" steht nur, welcher Mikrocontroller es nicht sein soll. Im Baukasten: ${availableText()} – oder „ohne Mikrocontroller".`)
      else if (/^(?:ja|yes|j\b|y\b|ok\b)/.test(t) && !/\besp/.test(t)) r.mcu = DEFAULT_MCU
      // „ESP32" ohne Variante: die Vorgabe – aber ausdrücklich gesagt, nicht still
      else if (/\besp\b|\besp[- ]?32\b/.test(t)) { r.mcu = DEFAULT_MCU; note = `„ESP32" ohne Variante: Ich nehme den ${controllerShort(DEFAULT_MCU)} (Vorgabe). Soll es ein anderer sein, die Variante nennen – im Baukasten: ${availableText()}.` }
      else if (/controller|mcu/.test(t)) r.mcu = DEFAULT_MCU
      else fail(`„${a.slice(0, 60)}" kenne ich nicht als Mikrocontroller. Im Baukasten: ${availableText()} – oder „ohne Mikrocontroller".`)
      if (understood && r.mcu !== NO_MCU && !isAvailable(r.mcu)) {
        // erkannt, aber ohne Baustein: der Wunsch bleibt stehen (nie still ersetzen); an der Ersatzfrage zählt das als
        // „nicht weitergekommen", damit noch einmal gefragt wird
        note = keep ? `Du bleibst bei ${controllerShort(r.mcu)}: Dafür gibt es im Baukasten keinen Baustein – so wird nichts gebaut.` : `${controllerShort(r.mcu)} gibt es im Baukasten noch nicht – verfügbar: ${availableText()}.`
        if (field === 'mcuAlt' && !keep) understood = false
      }
      // ein gewünschter Controller ohne Baustein, der ersetzt wird, bleibt als nicht umgesetzter Wunsch vermerkt
      if (was !== NO_MCU && !isAvailable(was) && r.mcu !== was) r.mcuWish = req.mcuWish ?? was
      // Regler-Auftrag, der erst durch die Antwort ohne Mikrocontroller bleibt: Die Vorgabe 3,3 V gilt dann nicht – es
      // bleiben die im Auftrag genannten Schienen (was an 3,3 V hängt, bringt normalize wieder mit)
      if (r.mcu === 'none' && req.mcu !== 'none') {
        const rails = supplyRails(req.summary)
        if (rails) r.rails = [...new Set([...rails, ...req.rails.filter(x => x !== 3.3)])]
      }
      break
    }
    case 'switchSide': case 'switchSideAlt': {
      // Rückfall auf die bloßen Wörter nur, wenn genau eine Seite unverneint dasteht („nicht Minus, sondern Plus" → Plus;
      // „Plus oder Minus, egal" → nicht verstanden). „Gemeinsames Plus" (= Minus schalten) erkennt schon namedSwitchSide.
      const loWord = present(t, '\\bminus\\b|masse\\s*schalt\\w*|\\blow\\b'), hiWord = present(t, '\\bplus\\b|\\bhigh\\b')
      const side = namedSwitchSide(t) ?? (loWord !== hiWord ? (hiWord ? 'high' : 'low') : undefined)
      // „nicht Minus, sondern Plus" ist kein bloßes Nein auf die Ersatzfrage, sondern nennt die Seite selbst
      const yes = replyYes(t), no = /^(?:nein|no\b|nicht|kein)/.test(t) && !(side && /^(?:nicht|kein)/.test(t))
      const was = req.switchSide
      // an der Ersatzfrage („stattdessen Minus schalten?") heißt „Ja" Low-Side, „Nein" bleibt bei Plus (nicht baubar)
      if (field === 'switchSideAlt' && (yes || no) && !(no && side === 'low')) r.switchSide = yes ? 'low' : 'high'
      else if (side) r.switchSide = side
      else fail(`In „${a.slice(0, 60)}" steht nicht, ob Plus (High-Side) oder Minus (Low-Side) geschaltet werden soll.`)
      if (understood && r.switchSide === 'high' && !LOAD_SWITCH.high) note = 'Plus schalten (High-Side) kann der Baukasten noch nicht – der Plan hält dafür an.'
      // eine eigene Antwort ausdrücklich bestätigen: Die Schaltseite entscheidet über den Schaltungstyp
      else if (understood && !/^(?:minus|plus) schalten \(|^(?:ja|nein)\b/.test(t)) note = r.switchSide === 'high' ? 'Gelesen: Plus wird geschaltet (High-Side) – die Lasten hängen an gemeinsamer Masse.' : 'Gelesen: Minus wird geschaltet (Low-Side) – die Lasten hängen gemeinsam an Plus.'
      if (was === 'high' && r.switchSide === 'low' && !LOAD_SWITCH.high) r.switchWish = 'high'
      break
    }
    case 'acSupply': {
      // externes Netzteil: Die Platine bekommt Gleichspannung – die Wechselspannung bleibt draußen
      const dcOnly = /gleichspannung|\bdc\b|kein\s+trafo/.test(t) && v === undefined
      if (/usb/.test(t) && (v === undefined || v <= 5.5)) r.power = range('usb', 5)
      else if (v !== undefined && v > 0 && v <= 60) r.power = range('dc', v)
      else if (v !== undefined) { fail(`${String(v).replace('.', ',')} V sind als Eingang zu viel – auf die Platine kommt nur Kleinspannung bis 60 V Gleichspannung.`); break }
      else if (!dcOnly) { fail(`In „${a.slice(0, 60)}" steht nicht, welche Gleichspannung das Netzteil liefert.`); break }
      delete r.acInput
      if (!dcOnly) r.todo = [...new Set([...(req.todo ?? []), `Netzteil extern: Die Platine wird mit ${String(r.power.source === 'usb' ? 5 : v).replace('.', ',')} V Gleichspannung aus einem externen Netzteil versorgt – Wechselspannung liegt nicht auf der Platine.`])]
      break
    }
    case 'pwm': {
      if (replyYes(t) || /pwm|dimm/.test(t) && !/^(?:nein|no\b|nicht|kein|ohne)/.test(t)) r.pwm = true
      else if (/^(?:nein|no\b|nicht|kein|ohne)|nur\s+(?:ein|schalten)/.test(t)) delete r.pwm
      else fail(`In „${a.slice(0, 60)}" steht nicht, ob per PWM gedimmt werden soll.`)
      break
    }
    case 'vout': {
      // Ausgangsspannung der Versorgungsplatine: 3,3 V und 5 V gibt es, alles andere fehlt im Baukasten
      const vs = [...t.matchAll(/(\d+(?:[.,]\d+)?)/g)].map(m => num(m[1])).filter(x => x > 0 && x <= 60)
      if (!vs.length) { fail(`In „${a.slice(0, 60)}" steht keine Spannung.`); break }
      r.rails = [...new Set(vs.filter(x => x === 5 || (x >= 3 && x <= 3.6)).map(x => x === 5 ? 5 : 3.3))]
      const other = vs.filter(x => !(x === 5 || (x >= 3 && x <= 3.6)))
      if (other.length) r.missing = [...new Set([...(req.missing ?? []), outMissingText(other)])]
      break
    }
    case 'cells': {
      const n = seriesCells(plainUnits(`${req.summary} Akku`)).n || Math.round((req.power.vMax / LIMITS.cell[1]))
      if (/parallel|\b1\s*s\b/.test(t)) r.power = range('battery', 3.7)
      else if (/reihe|serie|seriell|series|hintereinander|\b\d\s*s\b/.test(t)) r.power = range('dc', r1((Number(/\b(\d+)\s*s\b/.exec(t)?.[1]) || n) * 3.7), true)
      else fail(`In „${a.slice(0, 60)}" steht nicht, ob die Zellen in Reihe oder parallel geschaltet sind.`)
      break
    }
    case 'board': {
      const s = boardSize('platine ' + t)
      if (s && s !== 'case') r.board = { ...r.board, ...s }
      else if (!/offen|egal|automat|weiß\s+nicht|keine|klein/.test(t)) fail(`In „${a.slice(0, 60)}" steht kein Maß wie „80 × 60 mm".`)
      break
    }
    case 'rail5':
      if (replyYes(t)) r.rails = [...r.rails, 5]
      else if (!/^(?:nein|no\b|nicht|kein|ohne)/.test(t)) fail(`„${a.slice(0, 60)}" verstehe ich weder als Ja noch als Nein.`)
      break
    case 'motorVoltage': {
      const cells = seriesCells(a + ' Akku').n, mv = measure(t, 'v') ?? (cells ? r1(cells * 3.7) : undefined)
      if (mv !== undefined && mv > 0) r.motorVoltage = r2(clamp(mv, 0.1, 1000)); else fail(`In „${a.slice(0, 60)}" steht keine Spannung.`)
      break
    }
    case 'loadCurrent': {
      // Leistung statt Strom („20 W"): über die Spannung der Last umrechnen und den Rechenweg nennen
      const w = measure(t, 'w'), u = req.loadVoltage ?? (req.power.source === 'usb' ? 5 : req.power.source === 'battery' ? 3.7 : Math.abs(req.power.vMin - req.power.vMax / 1.1 * 0.9) <= 0.15 ? r1(req.power.vMax / 1.1) : req.power.vMin)
      const amps = /\d\s*-?\s*(?:m|milli)?a(?:mp\w*)?(?![a-zäöüß])/.test(t) || w === undefined ? measure(t, 'a') : w / u
      if (amps !== undefined && amps >= 50 && !/\da|\d\s+a/.test(t) && w === undefined) { fail(`„${a.slice(0, 60)}": Sind das Milliampere oder Ampere? Bitte mit Einheit angeben.`); break }
      if (amps !== undefined && amps > 0) {
        r.loadCurrent = Math.max(0.001, clamp(amps < 0.01 ? Math.round(amps * 1000) / 1000 : r2(amps), 0, 100))
        if (w !== undefined && amps === w / u) note = `${String(w).replace('.', ',')} W bei ${de1(u)} V sind ${String(r.loadCurrent).replace('.', ',')} A je Ausgang.`
        // war mehr gewünscht, als ein Baustein schafft, und wird nun gesenkt: der Wunsch bleibt als nicht umgesetzt vermerkt
        const lim = loadLimit(req)
        if ((req.loadCurrent ?? 0) > lim && r.loadCurrent < req.loadCurrent!) r.loadCurrentWish = req.loadCurrentWish ?? req.loadCurrent
        if (r.loadCurrent > lim) note = (note ? note + ' ' : '') + `${String(r.loadCurrent).replace('.', ',')} A je Ausgang schafft der Lastschalter im Baukasten nicht (höchstens ${de1(lim)} A) – der Plan hält dafür an.`
      } else fail(`In „${a.slice(0, 60)}" steht kein Strom.`)
      break
    }
    case 'qty': if (v !== undefined) r.qty = clamp(Math.round(v), 1, 10000); else fail(`In „${a.slice(0, 60)}" steht keine Stückzahl.`); break
    case 'counts.led': case 'counts.load': case 'counts.motor': {
      const kind = field.slice(7) as 'led' | 'load' | 'motor', n = countAnswer(t)
      if (!Number.isFinite(n) || n > COUNT_READ) fail(`In „${a.slice(0, 60)}" steht keine Anzahl, mit der ich etwas anfangen kann.`)
      else if (n === 0) { r.counts[kind] = 0; r.features = r.features.filter(x => x !== kind) }
      // zu viele Motoren meldet die Prüfung selbst; bei LEDs und Lasten nicht still kürzen
      else if (kind !== 'motor' && n > COUNT_MAX) { r.counts[kind] = COUNT_MAX; r.missing = [...new Set([...(req.missing ?? []), countCapText(n, kind === 'led' ? 'Status-LEDs' : 'Lastausgänge', COUNT_MAX)])] }
      else r.counts[kind] = n
      break
    }
    case 'counts.button': case 'counts.input': {
      const key = field === 'counts.button' ? 'button' : 'input', x: Extra = key === 'button' ? 'button' : 'inputs', max = key === 'button' ? BUTTON_MAX : INPUT_MAX, n = countAnswer(t)
      if (!Number.isFinite(n) || n > COUNT_READ) { fail(`In „${a.slice(0, 60)}" steht keine Anzahl, mit der ich etwas anfangen kann.`); break }
      r.extras = [...(req.extras ?? []).filter(e => e !== x), ...(n ? [x] : [])]; r.counts[key] = Math.min(n, max)
      if (n > max) r.missing = [...new Set([...(req.missing ?? []), countCapText(n, key === 'button' ? 'Taster' : 'Eingänge', max)])]
      break
    }
    case 'rails': r.rails = [...t.matchAll(/(\d+(?:[.,]\d+)?)/g)].map(m => num(m[1])).filter(x => x > 0 && x <= 24); break
    case 'name': if (a) r.name = a.slice(0, 40); break
    default: return free()
  }
  return { req: normalize(understood ? r : { ...req }), understood, ...(note ? { note } : {}) }
}

/** Satz für eine gekappte Anzahl („6 Taster") – steht unter „fehlt im Baukasten", damit der Plan anhält statt still zu kürzen. */
export const countCapText = (n: number, what: string, max: number) => `${n} ${what}: Der Baukasten setzt höchstens ${max} ${what} – gebaut würden ${max} statt ${n}. Die Anzahl ändern oder ausdrücklich mit ${max} weiterbauen.`
/** Bleibt der Nutzer bewusst bei etwas, das der Baukasten nicht bauen kann („Bei STM32 bleiben (nicht baubar)", „Nein, es muss Plus sein (nicht baubar)")? */
export const keepsUnbuildable = (answer: string): boolean => /^bei\s.*bleiben|nicht baubar/i.test(answer.trim())
const replyYes = (t: string) => /^(?:ja|yes|j\b|y\b|ok|gern|bitte)|bereitstellen|einbauen/.test(t) && !/^(?:nein|no\b|nicht|kein)/.test(t)
const outMissingText = (vs: number[]) => `Ausgangsspannung ${vs.map(v => String(v).replace('.', ',')).join(' V, ')} V: Im Baukasten gibt es nur Regler für 3,3 V und 5 V.`
/**
 * Beschreibt der Auftrag einen Spannungsregler und nennt Ausgangsspannungen? Dann die genannten Schienen (leer, wenn nur
 * eine nicht baubare genannt ist) – sonst undefined (kein Regler-Auftrag oder keine Ausgangsspannung genannt).
 */
function supplyRails(summary: string): number[] | undefined {
  const k = parseRequirements(summary).known
  if (!k.includes('regulator') || !k.some(x => x.startsWith('rail:'))) return undefined
  return k.filter(x => /^rail:[\d.]+$/.test(x)).map(x => Number(x.slice(5)))
}

/** Freie Antwort zu einem unbekannten Feld: was der Parser darin sicher erkennt, kommt dazu. */
function merge(r: Requirements, text: string): Requirements {
  const p = parseRequirements(text)
  const out: Requirements = { ...r, features: [...new Set([...r.features, ...p.req.features])] }
  if (p.req.extras?.length) out.extras = [...new Set([...(r.extras ?? []), ...p.req.extras])]
  // was der Baukasten nicht kann („mit Display", „für 230 V"), hält auch in einer Antwort den Plan an
  if (p.req.missing?.length) out.missing = [...new Set([...(r.missing ?? []), ...p.req.missing])]
  for (const k of p.known) {
    if (k === 'power') out.power = p.req.power
    else if (k === 'mcu') out.mcu = p.req.mcu
    else if (k === 'motorVoltage') out.motorVoltage = p.req.motorVoltage
    else if (k === 'motorCurrent') takeMotorAmps(out, p.req)
    else if (k === 'loadCurrent') out.loadCurrent = p.req.loadCurrent
    else if (k === 'railCurrent') out.railCurrent = p.req.railCurrent
    else if (k === 'inputKind') out.inputKind = p.req.inputKind
    else if (k === 'senseCurrent') out.senseCurrent = p.req.senseCurrent
    else if (k === 'pixelCurrent') out.pixelCurrent = p.req.pixelCurrent
    else if (k === 'loadVoltage') out.loadVoltage = p.req.loadVoltage
    else if (k === 'acInput') out.acInput = p.req.acInput
    else if (k === 'switchSide') out.switchSide = p.req.switchSide
    else if (k === 'pwm') out.pwm = true
    else if (k.startsWith('counts.')) out.counts = { ...out.counts, [k.slice(7)]: p.req.counts[k.slice(7) as 'led'] }
    else if (k === 'qty') out.qty = p.req.qty
    else if (k === 'board') out.board = { ...out.board, ...p.req.board }
    else if (k === 'rails') out.rails = [...new Set([...out.rails, ...p.req.rails])]
  }
  return out
}

// ---------- Prüfen ----------

/** Ein Prüfergebnis: blocking = der Entwurf lässt sich so nicht richtig bauen, der Nutzer muss entscheiden; sonst Hinweis. */
export interface RequirementIssue { text: string; blocking: boolean }

/** Zählwörter und Größen, die für sich kein Teil der Platine sind */
const NOT_A_PART = /^(?:stück|stk|volt|ampere|watt|ohm|grad|prozent|meter|zoll|hertz|bar|liter|sekunden?|minuten?|stunden?|tagen?|wochen?|monaten?|jahren?|uhr|mal|lagen?|layers?|platinen?|leiterplatten?|boards?|exemplare|zellen?|akkus?|batterien?|phasen?|kan[aä]l\w*|kern\w*|adern?|pins?|polen?|seiten?|euro|cent|teilen?|varianten?|fragen?|personen|räume?n?|zimmern?|etagen?|häusern?|geräten?|bauteilen?|quadrat\w*|milli\w+|kilo\w+|mega\w+|led|leds)$/
/** Gezählte Hauptwörter des Auftrags, die der Parser nicht kennt („4 Weichen", „3 Servos") – höchstens vier. */
function unreadParts(summary: string): string[] {
  const out: string[] = []
  for (const m of plainUnits(fixTypos(summary).text).matchAll(/(?<![\wäöüß.,-])(\d{1,2}|zwei|drei|vier|fünf|sechs|sieben|acht|neun|zehn)\s+([A-ZÄÖÜ][a-zäöüß]{3,}(?:-[A-ZÄÖÜ]?[a-zäöüß]+)*)(?![\wäöüß-])/gi)) {
    if (!/^[A-ZÄÖÜ]/.test(m[2]) || NOT_A_PART.test(m[2].toLowerCase()) || wantsSensor(m[2]) || out.includes(`${m[1]} ${m[2]}`)) continue
    const p = parseRequirements(`2 ${m[2]}`)
    if (p.req.features.length || p.req.extras?.length || p.req.missing?.length || p.known.some(k => k !== 'name')) continue
    out.push(`${m[1]} ${m[2]}`)
  }
  return out.slice(0, 4)
}
/** Baubare ESP32-Varianten außer der Vorgabe – „ESP32-C3, ESP32 (WROOM-32)" */
const withFamily = () => availableControllers().filter(c => /^esp32/.test(c.id) && c.id !== DEFAULT_MCU).map(c => c.short).join(', ')
/** Widersprüche und Werte, die mit den Bausteinen nicht gehen – als Sätze für den Nutzer. */
export function validateRequirements(req: Requirements): string[] {
  return checkRequirements(req).map(i => i.text)
}

/** Wie validateRequirements, aber mit Einstufung: Was blocking ist, muss der Ablauf dem Nutzer vorlegen, statt weiterzubauen. */
export function checkRequirements(req: Requirements): RequirementIssue[] {
  const issues: RequirementIssue[] = []
  const block = (text: string) => { issues.push({ text, blocking: true }) }
  const note = (text: string) => { issues.push({ text, blocking: false }) }
  const { source, vMin, vMax } = req.power
  const f = new Set(req.features)
  const de = (v: number) => String(r2(v)).replace('.', ',')
  for (const m of req.missing ?? []) block(m)
  // Controller ohne Baustein: nie still einen anderen bauen – nennen, was es wirklich gibt, und entscheiden lassen
  if (req.mcu !== NO_MCU && !isAvailable(req.mcu)) {
    const c = controllerById(req.mcu)
    block(`Mikrocontroller ${c?.short ?? req.mcu}: Dafür gibt es im Baukasten noch keinen Baustein (${c ? c.name : 'unbekannte Kennung'}). Verfügbar: ${availableText()}. Entscheide, ob damit oder ohne Mikrocontroller gebaut werden soll – still ersetzt wird nichts.`)
  }
  if (!(vMin > 0) || !(vMax > 0)) block('Die Eingangsspannung fehlt oder ist nicht positiv.')
  if (vMin > vMax) block(`Eingangsspannung: Minimum ${de(vMin)} V liegt über dem Maximum ${de(vMax)} V.`)
  if (vMax > LIMITS.buck3v3[1]) block(`Eingang bis ${de(vMax)} V: Die Schaltregler im Baukasten (AP63200/AP63205) vertragen höchstens 32 V – ein Vorregler oder ein anderer Regler ist nötig.`)
  if (source === 'usb' && (vMin < 4.3 || vMax > 5.5)) block(`USB liefert 5 V (4,5–5,5 V), nicht ${de(vMin)}–${de(vMax)} V.`)
  if (source === 'battery' && (vMin < 2.5 || vMax > 4.35)) block(`Eine Li-Ion-Zelle liegt bei 3,0–4,2 V; ${de(vMin)}–${de(vMax)} V passen nicht dazu (mehrere Zellen in Reihe: als Gleichspannungseingang angeben).`)
  if (vMax > LIMITS.ldoDirectMax && vMin < LIMITS.buck3v3[0]) block(`Eingang ${de(vMin)}–${de(vMax)} V: Unter 3,8 V regelt der AP63200 nicht mehr sauber auf 3,3 V, über 5,5 V wird der Längsregler zu heiß – den Bereich enger fassen.`)
  if (req.rails.includes(5)) {
    if (source === 'battery') block('5 V aus einer Li-Ion-Zelle braucht einen Aufwärtswandler – im Baukasten gibt es keinen.')
    else if (vMax > LIMITS.ldoDirectMax && vMin < LIMITS.buck5v[0]) block(`Für 5 V braucht der AP63205 mindestens 5,5 V am Eingang; der Eingang fällt bis ${de(vMin)} V.`)
  }
  if (source === 'dc' && vMax > LIMITS.revpolVds) block(`Eingang bis ${de(vMax)} V: Der Verpolschutz ist nur bis ${de(LIMITS.revpolVds)} V auslegbar – beim Stoß sperrt er Klemmspannung der TVS plus Betriebsspannung, und die MOSFETs des Baukastens enden bei 80 V.`)
  if (f.has('motor')) {
    const mv = req.motorVoltage
    if (mv !== undefined && (mv < LIMITS.drv8833[0] || mv > LIMITS.motorVmax)) block(`Motorspannung ${de(mv)} V liegt außerhalb der Motortreiber im Baukasten (2,7–${LIMITS.motorVmax} V) – es wird keiner eingesetzt; ${mv > LIMITS.motorVmax ? 'für höhere Spannungen einen externen Treiber wählen' : 'die Motorspannung auf mindestens 2,7 V anheben'} oder die Motorspannung ändern.`)
    if (mv === undefined && source === 'dc' && !inDrv(vMin, vMax)) block(`Die Motoren sollen aus dem Eingang laufen, aber ${de(vMin)}–${de(vMax)} V passen zu keinem Motortreiber im Baukasten (2,7–${LIMITS.motorVmax} V) – Motorspannung angeben.`)
    // Strom je Motor gegen den einzigen Treiber im Baukasten: nie still mit 1,5 A bauen, wenn mehr verlangt ist
    const mc = req.motorCurrent ?? 0, run = motorRunAmps(req), hv = driverTemp('drv8871', run) <= T_JUNCTION ? DRV8871.peak : DRV8871.amps
    const mMax = req.motorDrive === 'single' ? LIMITS.brushedA : bridgeFits(mv ?? vMin, mv ?? vMax, source === 'dc') ? VNH5019.amps : motorDriver(mv ?? vMin, mv ?? vMax, source === 'dc', DRV8871.peak, 0) === 'drv8871' ? hv : LIMITS.drv8833A
    if (mc > mMax) block(`Motorstrom ${de(mc)} A je Motor: Die Motorstufe im Baukasten (${req.motorDrive === 'single' ? 'MOSFET für eine Drehrichtung' : mMax > DRV8871.peak ? 'VNH5019A' : 'DRV8833 bzw. DRV8871'}) liefert ${mv === undefined || mMax > DRV8871.peak ? '' : `bei ${de(mv)} V `}${mMax === DRV8871.peak && req.motorDrive !== 'single' ? `beim Anlaufen höchstens ${de(mMax)} A (dauernd ${de(DRV8871.amps)} A)` : `dauerhaft höchstens ${de(mMax)} A`} je Motor – ${mMax > DRV8871.peak ? 'einen stärkeren Treiber gibt es im Baukasten nicht' : `mehr (bis ${VNH5019.amps} A) geht im Baukasten nur mit 12-V-Motoren`}. Entscheide: Motoren bis ${de(mMax)} A einsetzen oder die Motoren weglassen und über einen externen Treiber betreiben.`)
    if (req.counts.motor > 4) block(`${req.counts.motor} Motoren: mehr als zwei Treiber (4 Kanäle) sind im Entwurf nicht vorgesehen.`)
  }
  if (req.acInput !== undefined) {
    const v = req.acInput
    block(`Wechselspannung am Eingang${v ? ` (${de(v)} V AC)` : ''}: Gleichrichter und Siebung fehlen im Baukasten – der Entwurf baut nur Gleichspannungseingänge.${v ? ` Gleichgerichtet und gesiebt wären es im Leerlauf rund ${de(v * Math.SQRT2 - 1.4)} V (Scheitelwert ${de(v * Math.SQRT2)} V minus zwei Diodenstrecken), unter Last weniger und mit Brumm.` : ''} Entscheide: externes Netzteil mit Gleichspannung, oder bestätigen, dass doch Gleichspannung anliegt.`)
  }
  // 3,3 V aus weniger als 3,4 V geht nur mit einem Aufwärtswandler („2 AA-Batterien")
  if (source === 'dc' && req.rails.includes(3.3) && vMax > 0 && vMax < 3.4) block(`Eingang ${de(vMin)}–${de(vMax)} V: Das reicht nicht für 3,3 V auf der Platine – einen Aufwärtswandler gibt es im Baukasten nicht.`)
  // Lasten mit anderer Spannung als der Eingang: Die Lastklemmen führen die Eingangsspannung
  const ul = req.loadVoltage
  if (req.relayAmps !== undefined) { /* potentialfreie Kontakte auf der Platine: Die Last bringt ihre eigene Versorgung mit */ }
  else if (f.has('load') && ul !== undefined && source !== 'battery' && ul < vMin * 0.9) note(`Lasten für ${de(ul)} V an ${de(vMin)}–${de(vMax)} V Eingang: Das Plus an den Lastklemmen ist die Eingangsspannung – für ${de(ul)}-V-Lasten zu viel. Entweder Lasten für die Eingangsspannung nehmen oder ihr Plus aus einem eigenen ${de(ul)}-V-Netzteil holen (Masse gemeinsam) und an der Platine nur das geschaltete Minus anschließen.`)
  else if (f.has('load') && ul !== undefined && source !== 'battery' && ul > vMax * 1.1) note(`Lasten für ${de(ul)} V an ${de(vMin)}–${de(vMax)} V Eingang: Die Lastklemmen führen nur die Eingangsspannung, und einen Aufwärtswandler gibt es im Baukasten nicht. Ein eigenes ${de(ul)}-V-Netzteil für die Lasten geht nicht einfach dazu: Die Freilaufdiode würde die höhere Spannung in den Eingang leiten. Besser die ganze Platine mit ${de(ul)} V versorgen.`)
  else if (f.has('load') && ul !== undefined && source === 'dc' && vMax > vMin * 1.5) note(`Lasten für ${de(ul)} V an ${de(vMin)}–${de(vMax)} V Eingang: Die Lastklemmen führen die Eingangsspannung ungeregelt – die Lasten müssen den ganzen Bereich vertragen.`)
  // Gezählte Dinge, mit denen der Entwurf nichts anfangen kann („4 Weichen"): sagen, statt sie still wegzulassen
  const lost = unreadParts(sideless(req.summary))
  if (lost.length) note(`Im Auftrag steht ${lost.map(x => `„${x}"`).join(', ')} – das konnte ich keinem Baustein zuordnen, im Entwurf ist es nicht enthalten.`)
  // Controller, den der Auftrag nur ungefähr nennt: sagen, was wirklich gebaut wird
  const st = req.summary.toLowerCase()
  if (req.mcu === DEFAULT_MCU && !req.mcuWish && /\besp[- ]?32\b/.test(st) && !namedController(st)) note(`Im Auftrag steht „ESP32" ohne Variante: Geplant ist der ${controllerShort(DEFAULT_MCU)}. Soll es ein anderer sein (${withFamily()}), die Variante nennen.`)
  const lc = req.loadCurrent ?? 0, highOk = req.switchSide === 'high' && LOAD_SWITCH.high
  if (f.has('load') && highOk) {
    // High-Side: P-MOSFET im TO-252 – Grenze aus Eingangsspannung und Erwärmung gerechnet (loads.ts)
    const lim = loadLimit(req), d = highSideDesign(vMin, vMax, Math.max(lc, 0.5), !!req.pwm)
    if (lim > 0 && lc > lim) block(`Laststrom ${de(lc)} A je Ausgang: Der High-Side-Schalter (${d.fet.type} im TO-252) schafft bei ${de(vMin)}–${de(vMax)} V${req.pwm ? ' mit PWM' : ''} höchstens ${de(lim)} A je Ausgang – darüber wird er zu heiß (${de(d.pTot)} W wären rund ${de(d.dT)} K Erwärmung). Mit höchstens ${de(lim)} A je Ausgang lässt sich bauen; sonst die Last auf zwei Ausgänge verteilen oder über ein externes Relais oder Schütz schalten.`)
    else for (const p of d.problems) block('Plus schalten (High-Side): ' + p)
  } else if (f.has('load') && lc > loadLimit(req)) {
    const lowA = loadLimit(req), hi = LOAD_SWITCH.high && req.switchSide !== 'high' ? highSideMaxAmps(vMin, vMax, !!req.pwm) : 0
    block(`Laststrom ${de(lc)} A je Ausgang: Der größte Low-Side-Schalter im Baukasten (${lowA < LIMITS.lowsideA ? 'an einer Zelle zwei AO3400A parallel' : 'N-MOSFET im TO-252 mit Gate-Treiber'}) schafft dauerhaft etwa ${de(lowA)} A.` + (hi > lowA
      ? ` Für mehr Strom gibt es den High-Side-Schalter (P-MOSFET im TO-252, schaltet Plus, die Lasten hängen an gemeinsamer Masse): bei diesem Eingang bis ${de(hi)} A je Ausgang. Entscheide: Plus schalten oder höchstens ${de(lowA)} A je Ausgang.`
      : ` Mit höchstens ${de(lowA)} A je Ausgang lässt sich bauen; sonst die Last über ein externes Relais oder Schütz schalten.`))
  }
  // alle Lasten zusammen gegen den Verpolschutz, der den ganzen Eingangsstrom trägt
  const each = sharedLoadLimit(req)
  if (each !== undefined && lc > each && lc <= loadLimit(req)) block(`Laststrom zusammen ${de(lc * req.counts.load)} A: Der Verpolschutz (höchstens ${REV_PARALLEL} MOSFETs parallel) trägt bei ${de(vMin)}–${de(vMax)} V rund ${de(revpolMaxAmps(vMin, vMax))} A. Mit höchstens ${de(each)} A je Ausgang lässt sich bauen; sonst die Lasten auf zwei Platinen oder Einspeisungen aufteilen.`)
  if (f.has('load') && req.switchSide === 'high' && !LOAD_SWITCH.high) block('Plus schalten (High-Side, P-Kanal-MOSFET): Diesen Lastschalter gibt es im Baukasten noch nicht. Vorhanden ist nur der Low-Side-Schalter – ein N-Kanal-MOSFET schaltet Minus, die Lasten hängen gemeinsam an Plus. Für Lasten an gemeinsamer Masse passt das nicht; entscheide, ob auf Minus schalten (Low-Side) umgestellt wird.')
  if (f.has('load') && req.relayAmps !== undefined) {
    if (req.relayAmps > RELAY_MAX_A) block(`Relais mit ${de(req.relayAmps)} A je Kontakt: Das stärkste Relais im Baukasten schaltet ${de(RELAY_MAX_A)} A bei Kleinspannung. Weniger Strom vorsehen oder ein externes Relais bzw. Schütz an einen Lastausgang hängen.`)
    if (req.pwm) block('Relais lassen sich nicht dimmen: PWM braucht einen Lastausgang mit MOSFET. Entweder die Relais auf der Platine oder das Dimmen weglassen.')
  }
  if (f.has('load') && req.pwm && !highOk && lowsideFet(vMax, lc || 0.5, vMin) !== NFETS.big) {
    // Low-Side: Der GPIO lädt das Gate über 100 Ω um (angesetzt 10 mA, Gate-Ladung des AO3400A 7 nC) – beide Flanken zusammen
    const tSw = 2 * 7e-9 / 0.01, a = lc || 0.5, pSw = 0.5 * vMax * a * tSw * F_PWM
    note(`PWM-Dimmen: Der Low-Side-Schalter wird direkt vom GPIO über 100 Ω angesteuert, ohne Gate-Treiber. Seine Gate-Ladung (höchstens 7 nC) ist klein: Beide Flanken zusammen dauern rund ${de(tSw * 1e6)} µs, bei ${F_PWM / 1000} kHz und ${de(a)} A sind das höchstens ${de(pSw * 1000)} mW Schaltverlust je Ausgang. Über etwa 5 kHz am Muster die Erwärmung prüfen.`)
  }
  if (f.has('lipo') && source === 'dc' && vMax > LIMITS.mcp73831Max) block(`Der Laderegler verheizt die Differenz zur Zelle und ist nur bis 6 V am Eingang eingeplant; bei ${de(vMax)} V Versorgung braucht er 5 V aus einem eigenen Regler oder von USB.`)
  // Pinregeln und Fähigkeiten des gewählten Controllers (Katalog) – nur für Controller mit Baustein
  const ctl = controllerById(req.mcu), spec = controllerSpec(req.mcu), mc = ctl?.short ?? req.mcu
  const withCap = (ok: (id: string) => boolean) => availableControllers().filter(c => ok(c.id)).map(c => c.short).join(', ') || 'keiner'
  if (f.has('usb-serial') && req.mcu === DEFAULT_MCU) note('Der ESP32-S3 hat USB eingebaut (Programmieren und serielle Ausgabe) – ein USB-Seriell-Wandler ist dafür nicht nötig.')
  else if (f.has('usb-serial') && spec && (spec.prog === 'usb' || spec.prog === 'module')) note(`${mc}: USB ist ${spec.prog === 'usb' ? 'im Chip eingebaut' : 'auf dem Modul vorhanden'} (Programmieren und serielle Ausgabe) – ein USB-Seriell-Wandler ist dafür nicht nötig.`)
  else if (f.has('usb-serial') && spec?.prog === 'isp' && f.has('rs485')) note(`USB-Seriell nicht eingesetzt: Der ${mc} hat nur eine serielle Schnittstelle, und die braucht hier RS-485. Programmiert wird über den ISP-Stecker.`)
  if (f.has('wifi') && req.mcu === 'none') block('WLAN/Bluetooth braucht einen Mikrocontroller.')
  const mesh = f.has('wifi') && spec && present(req.summary.toLowerCase(), MESH) && !/zigbee/i.test(ctl?.radio ?? '')
  if (f.has('wifi') && spec && !ctl?.radio && !mesh) block(`WLAN/Bluetooth: Der ${mc} hat keinen Funk. Controller mit Funk im Baukasten: ${withCap(id => !!controllerById(id)?.radio)}.`)
  else if (f.has('wifi') && spec && /bluetooth|\bble\b/i.test(req.summary) && ctl?.radio && !/bluetooth/i.test(ctl.radio)) block(`Bluetooth: Der ${mc} hat nur ${ctl?.radio}. Controller mit Bluetooth im Baukasten: ${withCap(id => /bluetooth/i.test(controllerById(id)?.radio ?? ''))}.`)
  // Ein Controller ganz ohne Funk ist damit schon genannt: Der Vorschlag mit Zigbee kann auch Bluetooth
  if (mesh) block(`Zigbee/Thread: Der ${mc} hat ${ctl?.radio ? `nur ${ctl.radio}` : 'keinen Funk'}. Controller mit Zigbee und Thread im Baukasten: ${withCap(id => /zigbee/i.test(controllerById(id)?.radio ?? ''))}.`)
  if (f.has('can') && spec && !spec.can) block(`CAN-Bus: Der ${mc} hat keinen CAN-Controller – der Baustein im Baukasten ist nur der Transceiver (SN65HVD230). Controller mit CAN im Baukasten: ${withCap(id => !!controllerSpec(id)?.can)}.`)
  if (f.has('rs485') && spec && !spec.free.some(p => p.caps.includes('tx'))) block(`RS-485: Der ${mc} hat keinen freien UART (der eine dient zum Programmieren). Controller mit freiem UART im Baukasten: ${withCap(id => !!controllerSpec(id)?.free.some(p => p.caps.includes('tx')))}.`)
  if (req.mcu === 'none' && req.features.some(x => NEEDS_MCU.includes(x))) note('Ohne Mikrocontroller bleiben die Steuereingänge (LEDs, Lasten, Busse) offen und führen nur auf Anschlüsse.')
  // wie plan.ts: je Motor IN1/IN2, dazu einmal MOT_SLEEP und MOT_FAULT für alle Treiber
  const nMot = f.has('motor') ? Math.min(req.counts.motor, 4) : 0
  const x = new Set(req.extras ?? [])
  const gpio = (req.esc ?? 0) + req.counts.led + req.counts.load + (req.motorDrive === 'single' ? nMot : nMot > 0 ? ((req.motorCurrent ?? 0) > LIMITS.drv8833A ? 3 * nMot + 1 : 2 * nMot + 2) : 0) + (f.has('can') ? 2 : 0) + (f.has('rs485') ? 3 : 0) + (f.has('i2c') ? 2 : 0)
    + (x.has('inputs') ? req.counts.input ?? 0 : 0) + (x.has('button') ? req.counts.button ?? 0 : 0) + (x.has('vsense') ? 1 : 0) + (x.has('signal') ? 1 : 0) + (x.has('imu') ? 1 : 0) + (x.has('sd') ? 4 : 0) + (x.has('rfid') ? 5 : 0) + (x.has('pixel') ? req.counts.strip ?? 1 : 0) + ioPins(req)
  if (x.has('sd') && spec && !sdFits(req.mcu)) block(`SD-Karte: Am ${mc} liegen die SPI-Pins fest und sind schon belegt – der Kartenhalter geht mit ESP32 oder Raspberry Pi Pico.`)
  if (x.has('rfid') && spec && !sdFits(req.mcu)) block(`RFID/NFC: Am ${mc} liegen die SPI-Pins fest und sind schon belegt – das Lesemodul geht mit ESP32 oder Raspberry Pi Pico.`)
  if (x.has('isense') && source !== 'dc') block('Strommessung: Der Messwiderstand sitzt im Baukasten nur in der Versorgung über die Klemme, nicht in USB oder Akku. Entscheide: Versorgung über Klemme oder die Strommessung weglassen.')
  if (x.has('isense') && source === 'dc' && !senseFor(surgeVolts(vMax))) block(`Strommessung: Die Messeingänge vertragen höchstens ${SENSORS[1].vAbs} V, beim Stoß stehen hier bis ${de(surgeVolts(vMax))} V an.`)
  if (req.mcu === 'esp32s3' && gpio > SAFE_GPIO_COUNT) block(`${gpio} Signale, aber nur ${SAFE_GPIO_COUNT} sichere GPIOs am ESP32-S3 – Port-Erweiterung (z. B. über I²C) nötig.`)
  else if (spec && req.mcu !== 'esp32s3' && gpio > spec.free.length) block(`${gpio} Signale, aber der ${mc} hat nur ${spec.free.length} frei vergebbare Pins – weniger Funktionen wählen oder einen Controller mit mehr Pins nehmen (${withCap(id => (controllerSpec(id)?.free.length ?? 0) >= gpio)}).`)
  if (x.has('protect') && source !== 'dc') note('Eingangsschutz (Sicherung und TVS) gibt es nur für einen Gleichspannungseingang an der Klemme – bei USB schützt schon die ESD-Diode der Buchse.')
  if (x.has('busprotect') && !f.has('can') && !f.has('rs485')) note('Busschutz braucht CAN oder RS-485 – ohne Bus nicht eingesetzt.')
  if (f.has('crystal') && req.mcu === 'esp32s3') note('Das ESP32-S3-Modul hat seinen Quarz eingebaut; ein zusätzlicher Quarz ist nicht nötig.')
  else if (f.has('crystal') && spec) note(`${mc}: Der Takt gehört schon zum Baustein des Controllers; ein zusätzlicher Quarz ist nicht nötig.`)
  const { w, h, layers } = req.board
  if ((w !== undefined && (w < 10 || w > 500)) || (h !== undefined && (h < 10 || h > 500))) block('Platinengröße außerhalb 10–500 mm.')
  if (layers !== undefined && layers !== 2 && layers !== 4) block('Lagenzahl muss 2 oder 4 sein.')
  if (!(req.qty >= 1)) block('Stückzahl muss mindestens 1 sein.')
  return issues
}

// ---------- Sprachmodell ----------

/** JSON-Schema für Ollama `format` (strukturierte Ausgabe). Bewusst flach und ohne $ref – kleine Modelle halten sich so besser daran. */
export const REQUIREMENTS_SCHEMA: object = {
  type: 'object',
  properties: {
    name: { type: 'string', description: 'kurzer Projektname' },
    summary: { type: 'string', description: 'Wunsch des Nutzers in einem Satz' },
    power: {
      type: 'object',
      properties: {
        source: { type: 'string', enum: ['usb', 'dc', 'battery'], description: 'usb = USB-C 5 V, dc = Netzteil/Klemme, battery = eine Li-Ion-Zelle' },
        vMin: { type: 'number', description: 'kleinste Eingangsspannung in V' },
        vMax: { type: 'number', description: 'größte Eingangsspannung in V' }
      },
      required: ['source', 'vMin', 'vMax']
    },
    rails: { type: 'array', items: { type: 'number' }, description: 'gewünschte Versorgungen in V, z. B. [3.3] oder [5, 3.3]' },
    mcu: { type: 'string', enum: MCU_IDS, description: 'Kennung des genannten Mikrocontrollers, sonst die Vorgabe; none = ohne' },
    features: { type: 'array', items: { type: 'string', enum: FEATURES } },
    counts: {
      type: 'object',
      properties: { led: { type: 'integer', minimum: 0 }, load: { type: 'integer', minimum: 0 }, motor: { type: 'integer', minimum: 0 } },
      required: ['led', 'load', 'motor']
    },
    loadCurrent: { type: 'number', description: 'Strom je Lastausgang in A' },
    acInput: { type: 'number', description: 'nur wenn der Auftrag Wechselspannung als Versorgung nennt (Trafo, „24 V AC"): Effektivwert in V' },
    switchSide: { type: 'string', enum: ['low', 'high'], description: 'low = Minus wird geschaltet (Lasten gemeinsam an Plus), high = Plus wird geschaltet (Lasten an gemeinsamer Masse); nur angeben, wenn der Auftrag es sagt' },
    pwm: { type: 'boolean', description: 'true, wenn Lasten per PWM gedimmt/geregelt werden sollen' },
    motorVoltage: { type: 'number', description: 'Motorspannung in V' },
    motorCurrent: { type: 'number', description: 'Strom je Motor in A, nur wenn der Auftrag ihn nennt' },
    motorRun: { type: 'number', description: 'Dauer- oder Nennstrom je Motor in A, nur wenn so genannt' },
    motorPeak: { type: 'number', description: 'Anlauf- oder Blockierstrom je Motor in A, nur wenn so genannt' },
    board: {
      type: 'object',
      properties: { w: { type: 'number' }, h: { type: 'number' }, layers: { type: 'integer', enum: [2, 4] }, holes: { type: 'object', properties: { n: { type: 'integer' }, d: { type: 'string', enum: ['M2', 'M2.5', 'M3', 'M4'] }, pitch: { type: 'number' } }, description: 'Befestigungslöcher, nur wenn genannt' } }
    },
    qty: { type: 'integer', minimum: 1 },
    missing: { type: 'array', items: { type: 'string' }, description: 'Gewünschtes, das der Baukasten nicht bauen kann – je ein kurzer Eintrag „Stichwort: Grund" (z. B. „SD-Karte: kein Kartenhalter im Baukasten"); sonst []' }
  },
  required: ['name', 'summary', 'power', 'rails', 'mcu', 'features', 'counts', 'board', 'qty', 'missing']
}

const holeWish = (v: unknown): HoleWish | undefined => { const o = v as { n?: unknown; d?: unknown; pitch?: unknown } | undefined, n = Number(o?.n), pitch = Number(o?.pitch); return o && typeof o === 'object' && Number.isFinite(n) && n >= 0 ? { n: Math.min(12, Math.round(n)), d: (String(o.d ?? 'M3').toUpperCase().replace(',', '.') in SCREWS ? String(o.d ?? 'M3').toUpperCase().replace(',', '.') : 'M3') as HoleWish['d'], ...(pitch >= 10 && pitch <= 200 ? { pitch } : {}) } : undefined }
/** Zahl aus Zahl oder Text („24 V", „3,3") – sonst undefined. */
function asNum(v: unknown): number | undefined {
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined
  if (typeof v === 'string') { const n = firstNum(v); return n !== undefined && Number.isFinite(n) ? n : undefined }
  return undefined
}
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {})

/** missing aus Modell-JSON: nur Texte, gekürzt, höchstens acht – undefined, wenn das Feld fehlt oder kein Array ist. */
export function coerceMissing(v: unknown): string[] | undefined {
  if (!Array.isArray(v)) return undefined
  return [...new Set(v.filter((x): x is string => typeof x === 'string' && !!x.trim()).map(x => x.trim().slice(0, 300)))].slice(0, 8)
}

/** Modell-Antwort als Objekt: nimmt auch einen JSON-Text (mit oder ohne ```-Zaun); was kein Objekt ist, wird {}. */
export function rawObject(raw: unknown): Record<string, unknown> {
  let src: unknown = raw
  if (typeof raw === 'string') {
    const s = raw.replace(/^[\s\S]*?```(?:json)?/i, '').replace(/```[\s\S]*$/, '')
    const a = s.indexOf('{'), b = s.lastIndexOf('}')
    try { src = a >= 0 && b > a ? JSON.parse(s.slice(a, b + 1)) : {} } catch { src = {} }
  }
  return obj(src)
}
const MCU_NONE = /none|kein|ohne|^no/, MCU_ESP = /esp/
/** Feldwert mcu des Modells → Kennung: 'none', ein Controller aus dem Katalog, ein allgemeines „esp" (Vorgabe) – sonst undefined. */
function mcuFromValue(raw: string): string | undefined {
  if (!raw) return undefined
  if (MCU_NONE.test(raw)) return NO_MCU
  return controllerFromValue(raw)?.id ?? (MCU_ESP.test(raw) ? DEFAULT_MCU : undefined)
}
/** Hat das Modell den Mikrocontroller selbst entschieden (gültiger Wert im Feld mcu)? Ein fehlendes oder unlesbares Feld ist keine Entscheidung. */
export function statesMcu(raw: unknown): boolean {
  const m = rawObject(raw).mcu
  return typeof m === 'string' && mcuFromValue(m.toLowerCase()) !== undefined
}

/**
 * Säubert beliebiges Modell-JSON: unbekannte Werte fallen weg, Zahlen werden begrenzt, fehlende Felder kommen aus fallback.
 * Nimmt auch einen JSON-Text (mit oder ohne ```-Zaun).
 * missing: Was das Modell als „fehlt im Baukasten" meldet, kommt zu fallback.missing dazu ('merge', Vorgabe) – entfernen
 * darf es nichts, was der Parser gefunden hat (Netzspannung!). 'replace' übernimmt die Liste des Modells ganz (Nachträge,
 * deren Änderung der Nutzer bestätigt).
 */
export function coerceRequirements(raw: unknown, fallback: Requirements, opt: { missing?: 'merge' | 'replace' } = {}): Requirements {
  const o = rawObject(raw), fb = fallback
  const str = (v: unknown, d: string, max: number) => typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : d

  const p = obj(o.power)
  const srcRaw = typeof p.source === 'string' ? p.source.toLowerCase() : ''
  const source: PowerSource = srcRaw === 'usb' || srcRaw === 'dc' || srcRaw === 'battery' ? srcRaw
    : /usb/.test(srcRaw) ? 'usb' : /akku|batter|li/.test(srcRaw) ? 'battery' : /dc|netz|supply|adapter/.test(srcRaw) ? 'dc' : fb.power.source
  let vMin = asNum(p.vMin), vMax = asNum(p.vMax)
  if (source !== fb.power.source && vMin === undefined && vMax === undefined) ({ vMin, vMax } = range(source, source === 'dc' ? 12 : 5))
  // ohne Spannung im JSON gilt der Bereich aus fallback (nicht 21,6–21,6 V aus dessen Minimum)
  if (vMin === undefined && vMax === undefined) ({ vMin, vMax } = fb.power)
  // nur Unsinn abfangen, nicht passend machen: Was zu hoch ist, muss die Prüfung mit dem echten Wert melden
  vMin = clamp(vMin ?? vMax ?? fb.power.vMin, 0.5, 1000); vMax = clamp(vMax ?? vMin, 0.5, 1000)
  if (vMin > vMax) [vMin, vMax] = [vMax, vMin]

  const rails = Array.isArray(o.rails) ? [...new Set(o.rails.map(asNum).filter((v): v is number => v !== undefined && v >= 0.8 && v <= 24).map(r2))] : fb.rails
  const feats = Array.isArray(o.features) ? o.features.map(x => String(x).toLowerCase().trim().replace(/_/g, '-')).map(x => x === 'i²c' ? 'i2c' : x === 'rs-485' ? 'rs485' : x === 'ble' || x === 'bluetooth' ? 'wifi' : x === 'relay' || x === 'relais' ? 'load' : x).filter((x): x is Feature => FEATURES.includes(x as Feature)) : fb.features
  const c = obj(o.counts)
  const cnt = (v: unknown, d: number, max: number) => { const n = asNum(v); return n === undefined ? d : clamp(Math.round(n), 0, max) }
  const b = obj(o.board)
  const bw = asNum(b.w), bh = asNum(b.h), bl = asNum(b.layers)
  const board: Requirements['board'] = {
    ...(bw !== undefined && bw > 0 ? { w: clamp(bw, 1, 5000) } : fb.board.w !== undefined ? { w: fb.board.w } : {}),
    ...(bh !== undefined && bh > 0 ? { h: clamp(bh, 1, 5000) } : fb.board.h !== undefined ? { h: fb.board.h } : {}),
    ...(bl === 2 || bl === 4 ? { layers: bl as 2 | 4 } : fb.board.layers ? { layers: fb.board.layers } : {}),
    ...(holeWish(b.holes) ?? fb.board.holes ? { holes: holeWish(b.holes) ?? fb.board.holes } : {})
  }
  const lc = asNum(o.loadCurrent), mv = asNum(o.motorVoltage), qty = asNum(o.qty)
  const mcuRaw = typeof o.mcu === 'string' ? o.mcu.toLowerCase() : ''
  const out: Requirements = {
    name: str(o.name, fb.name, 40),
    summary: str(o.summary, fb.summary, 500),
    power: { source, vMin: r2(vMin), vMax: r2(vMax) },
    rails: rails.length ? rails : fb.rails,
    mcu: mcuFromValue(mcuRaw) ?? fb.mcu,
    features: [...new Set(feats)],
    // dieselben Höchstzahlen wie im Parser; zu viele Motoren meldet die Prüfung, zu viele LEDs und Lasten der Satz unten
    counts: { led: cnt(c.led, fb.counts.led, COUNT_MAX), load: cnt(c.load, fb.counts.load, COUNT_MAX), motor: cnt(c.motor, fb.counts.motor, COUNT_READ), ...(() => { const p = cnt(c.pixel, fb.counts.pixel ?? 0, 5000), s = cnt(c.strip, fb.counts.strip ?? 0, STRIP_MAX); return { ...(p ? { pixel: p } : {}), ...(s ? { strip: s } : {}) } })() },
    board,
    qty: qty !== undefined ? clamp(Math.round(qty), 1, 10000) : fb.qty
  }
  if (lc !== undefined && lc > 0) out.loadCurrent = r2(clamp(lc, 0.01, 100)); else if (fb.loadCurrent !== undefined) out.loadCurrent = fb.loadCurrent
  if (fb.loadVoltage !== undefined) out.loadVoltage = fb.loadVoltage
  if (o.rfidPins === 'irq1' || o.rfidPins === undefined && fb.rfidPins === 'irq1') out.rfidPins = 'irq1'
  const amb = asNum(o.ambient) ?? fb.ambient; if (amb !== undefined) out.ambient = clamp(amb, 0, 85)
  const ra = asNum(o.relayAmps) ?? fb.relayAmps
  if (ra !== undefined && ra > 0) out.relayAmps = r2(clamp(ra, 0.01, 50))
  if (o.motorDrive === 'single' || (o.motorDrive === undefined && fb.motorDrive)) out.motorDrive = 'single'
  if (mv !== undefined && mv > 0) out.motorVoltage = r2(clamp(mv, 0.1, 1000)); else if (fb.motorVoltage !== undefined) out.motorVoltage = fb.motorVoltage
  const mcur = asNum(o.motorCurrent) ?? fb.motorCurrent
  if (mcur !== undefined && mcur > 0) {
    out.motorCurrent = r2(clamp(mcur, 0.01, 50))
    // die Bedeutung aus dem Satz gilt nur für dieselbe Zahl
    const same = out.motorCurrent === fb.motorCurrent
    for (const k of ['motorRun', 'motorPeak'] as const) { const v = asNum(o[k]) ?? (same ? fb[k] : undefined); if (v !== undefined && v > 0) { out[k] = r2(clamp(v, 0.01, 50)); out.motorCurrent = Math.max(out.motorCurrent, out[k]!) } }
  }
  const rcur = asNum(o.railCurrent) ?? fb.railCurrent
  if (rcur !== undefined && rcur > 0) out.railCurrent = r2(clamp(rcur, 0.01, 100))
  const en = asNum(o.esc) ?? fb.esc
  if (en !== undefined && en > 0) { out.esc = Math.min(ESC_MAX, Math.round(en)); if (o.escBec === true || o.escBec === undefined && fb.escBec) out.escBec = true }
  const ik = o.inputKind === 'dry' || o.inputKind === 'signal' ? o.inputKind : fb.inputKind
  if (ik) out.inputKind = ik
  const pcur = asNum(o.pixelCurrent) ?? fb.pixelCurrent
  if (pcur !== undefined && pcur > 0) out.pixelCurrent = r2(clamp(pcur, 0.01, 100))
  if (o.sensorPlug === true || o.sensorPlug === undefined && fb.sensorPlug) out.sensorPlug = true
  const scur = asNum(o.senseCurrent) ?? fb.senseCurrent
  if (scur !== undefined && scur > 0) out.senseCurrent = r2(clamp(scur, 0.01, 100))
  // Schaltseite, PWM und ersetzte Wünsche: aus dem JSON, soweit gültig, sonst aus fallback (normalize räumt auf)
  const side = (v: unknown): SwitchSide | undefined => v === 'low' || v === 'high' ? v : undefined
  const ss = side(typeof o.switchSide === 'string' ? o.switchSide.toLowerCase() : undefined) ?? fb.switchSide
  if (ss) out.switchSide = ss
  const sw = side(o.switchWish) ?? fb.switchWish
  if (sw) out.switchWish = sw
  if (typeof o.pwm === 'boolean' ? o.pwm : fb.pwm) out.pwm = true
  // Wechselspannung: Der Parser entscheidet (fallback); das Modell darf sie zusätzlich melden, aber nicht wegnehmen
  const ac = fb.acInput ?? asNum(o.acInput)
  if (ac !== undefined && ac >= 0 && ac <= 60) out.acInput = r2(ac)
  const lw = asNum(o.loadCurrentWish) ?? fb.loadCurrentWish
  if (lw !== undefined && lw > 0) out.loadCurrentWish = r2(clamp(lw, 0.01, 50))
  const wish = typeof o.mcuWish === 'string' ? controllerFromValue(o.mcuWish)?.id : fb.mcuWish
  if (wish) out.mcuWish = wish
  const mm = coerceMissing(o.missing)
  const missing = mm && opt.missing === 'replace' ? mm : [...new Set([...(fb.missing ?? []), ...(mm ?? [])])]
  for (const [k, what] of [['led', 'Status-LEDs'], ['load', 'Lastausgänge']] as const) { const n = asNum(c[k]); if (n !== undefined && Math.round(n) > COUNT_MAX) missing.push(countCapText(Math.round(n), what, COUNT_MAX)) }
  if (missing.length) out.missing = missing
  // Ergänzungen und Vormerkungen: aus dem JSON, soweit gültig, sonst aus fallback (das Modell liefert sie nicht)
  const ex = Array.isArray(o.extras) ? o.extras.map(v => String(v).toLowerCase().trim()).filter((v): v is Extra => EXTRAS.includes(v as Extra)) : fb.extras ?? []
  if (ex.length) out.extras = [...new Set(ex)]
  const ci = asNum(c.input), cb = asNum(c.button)
  if (ci !== undefined) out.counts.input = clamp(Math.round(ci), 0, INPUT_MAX); else if (fb.counts.input !== undefined) out.counts.input = fb.counts.input
  for (const id of IO_IDS) if (id !== 'estop') { const v = asNum(c[id]) ?? fb.counts[id]; if (v !== undefined) out.counts[id] = clamp(Math.round(v), 0, IO_MAX[id]) }
  const ar = asNum(o.anaRange) ?? fb.anaRange, st = String(o.stepperType ?? fb.stepperType ?? '').toUpperCase(), sc = asNum(o.stepperCurrent) ?? fb.stepperCurrent
  const nr = asNum(o.ntcR) ?? fb.ntcR
  if (nr === 10000 || nr === 100000) out.ntcR = nr
  if (ar === 3.3 || ar === 5 || ar === 10) out.anaRange = ar
  if (st in STEPPERS) out.stepperType = st as StepperType
  if (sc !== undefined && sc > 0) out.stepperCurrent = sc
  const no = asNum(o.ntcOhm) ?? (asNum(o.ntcR) === undefined ? fb.ntcOhm : undefined), nb = asNum(o.ntcBeta) ?? fb.ntcBeta
  if (no !== undefined && no >= 100) out.ntcOhm = no
  if (nb !== undefined && nb >= 1000) out.ntcBeta = nb
  if (cb !== undefined) out.counts.button = clamp(Math.round(cb), 0, BUTTON_MAX); else if (fb.counts.button !== undefined) out.counts.button = fb.counts.button
  const todo = Array.isArray(o.todo) ? o.todo.filter((v): v is string => typeof v === 'string' && !!v.trim()).map(v => v.trim().slice(0, 300)).slice(0, 12) : fb.todo
  if (todo?.length) out.todo = todo
  return normalize(out)
}

// ---------- Ehrlichkeit: was fehlt, was ist abgedeckt ----------

/** Was ein Modell gern als „fehlt" meldet, obwohl es nicht auf die Platine gehört oder der I²C-Stecker es abdeckt. */
const NOT_A_BLOCK = /gehäuse|firmware|software|programm|\bapp\b|\bcode\b|norm|zertifi|\bce\b|dokumentation|kabel|netzteil|sensor|fühler|\bakku\b|batterie/i
/**
 * „Fehlt im Baukasten" aus Parser und Modell zusammenführen: Die Sätze des Parsers bleiben, vom Modell kommt dazu, was
 * ein anderes Stichwort hat – kurz, höchstens vier, und nur, was der Baukasten wirklich nicht kann (meldet das Modell
 * „Relais" oder „CAN" als fehlend, erkennt der Parser darin eine vorhandene Funktion und der Eintrag fällt weg).
 * order = Auftragstext: Was der Parser dort gesehen und bewusst nicht gemeldet hat („ohne Display", I²C-OLED am
 * I²C-Stecker, „für den Raspberry Pi"), bringt auch das Modell nicht zurück – kleine Modelle listen Verneintes gern mit auf.
 */
export function mergeMissing(parser: string[] | undefined, model: string[] | undefined, order = ''): string[] {
  const out = [...(parser ?? [])], labels = new Set(out.map(m => missingLabel(m).toLowerCase()))
  const ot = order.toLowerCase(), skipped = order ? missingIn(ot).skipped : []
  let added = 0
  for (const raw of model ?? []) {
    const m = raw.trim().slice(0, 160), label = missingLabel(m), key = label.toLowerCase()
    if (!m || added >= 4 || labels.has(key) || out.includes(m)) continue
    if (NOT_A_BLOCK.test(label)) continue
    // das Stichwort des Modells steht im Auftrag nur verneint („ohne Kamera")
    if (ot && negated(ot, escRe(key))) continue
    const p = parseRequirements(label)
    // ein anderer Mikrocontroller ist kein „fehlt"-Eintrag: Das Feld mcu trägt ihn, die Prüfung hält den Plan dafür an
    if (controllerInText(label) || controllerInText(m.split(':')[0] ?? '')) continue
    // der Parser kennt das Stichwort: entweder als vorhandene Funktion/Ergänzung (dann fehlt es nicht) oder selbst als
    // „fehlt" – dann gilt sein Satz, außer er hat das Stichwort im Auftrag gesehen und bewusst nicht gemeldet
    if (p.req.features.length || p.req.extras?.length) continue
    if (p.req.missing?.length) {
      for (const c of p.req.missing) if (!out.includes(c) && !skipped.includes(c)) { out.push(c); labels.add(missingLabel(c).toLowerCase()); added++ }
      continue
    }
    labels.add(key); out.push(m); added++
  }
  return out
}

/** Nimmt der Text einen „fehlt im Baukasten"-Punkt ausdrücklich zurück („ohne Display", „SD-Karte brauche ich nicht")? */
export function withdrawsMissing(text: string, sentence: string): boolean {
  const t = text.toLowerCase(), re = MISSING.find(([, x]) => x === sentence)?.[0]
  return (!!re && negated(t, re)) || negated(t, escRe(missingLabel(sentence).toLowerCase()))
}

export interface Coverage {
  /** umgesetzte Punkte des Auftrags */
  done: string[]
  /** nur als Ersatz oder Anschluss gebaut: steht bei den Annahmen, zählt nicht als umgesetzt */
  assumed?: string[]
  /** nicht umgesetzte Punkte: fehlt im Baukasten, vom Nutzer weggelassen oder nicht im Plan */
  open: string[]
  covered: number; total: number; complete: boolean
  /** „Auftrag abgedeckt: 5 von 6 – nicht umgesetzt: SD-Karte" */
  text: string
}
/**
 * Auftragserfüllung: Welche Punkte der Anforderungen stecken im Plan (Bausteine nach ihrer Kennung), welche nicht?
 * dropped = „fehlt im Baukasten"-Sätze, die der Nutzer herausgenommen hat, um trotzdem zu bauen – sie bleiben nicht
 * umgesetzt. Reine Funktion; die Note (score.ts) bewertet nur das Layout und weiß vom Auftrag nichts.
 */
export function coverage(req: Requirements, blockIds: string[], dropped: string[] = []): Coverage {
  const done: string[] = [], open: string[] = [], assumed: string[] = []
  const n = (id: string) => blockIds.filter(b => b === id).length, has = (...ids: string[]) => ids.some(id => n(id) > 0)
  const item = (ok: boolean, label: string, why = 'nicht im Plan') => { if (ok) done.push(label); else open.push(`${label} (${why})`) }
  const ctl = controllerById(req.mcu), mcu = req.mcu !== NO_MCU, mcuBlock = ctl?.block ?? req.mcu
  const f = new Set(req.features), x = new Set(req.extras ?? [])
  const src = req.power.source
  // Steckmodul mit eigener USB-Buchse (Pico): Die USB-Versorgung läuft über das Modul – eine USB-C-Buchse auf der Platine
  // gibt es dann nicht, der Wunsch ist trotzdem erfüllt
  const modUsb = src === 'usb' && !has('usbc') && ctl?.spec?.supply === 'module' && !!ctl.usb && has(mcuBlock)
  item(src === 'usb' ? has('usbc') || modUsb : src === 'dc' ? has('pwr_in') : has('j_bat', 'lipo'), modUsb ? `Versorgung über die USB-Buchse des Moduls (${ctl!.short})` : src === 'usb' ? 'Versorgung über USB-C' : src === 'dc' ? 'Versorgung über Klemme' : 'Versorgung aus Li-Ion-Zelle')
  if (mcu) item(has(mcuBlock), `Mikrocontroller ${ctl?.short ?? req.mcu}`, ctl?.available ? 'nicht im Plan' : 'fehlt im Baukasten')
  // gewünschter Controller, der mit Zustimmung ersetzt wurde: bleibt ein nicht umgesetzter Punkt des Auftrags
  if (req.mcuWish && req.mcuWish !== req.mcu) open.push(`Mikrocontroller ${controllerShort(req.mcuWish)} (${isAvailable(req.mcuWish) ? 'kann nicht alles Gewünschte' : 'fehlt im Baukasten'}, ${mcu ? `ersetzt durch ${ctl?.short ?? req.mcu}` : 'ohne Mikrocontroller gebaut'})`)
  // 5 V: aus dem Regler oder (bis 5,5 V Eingang) direkt vom Eingang. Ohne Mikrocontroller ist die Schiene der Zweck der
  // Platine – ein Regler ohne Anschluss nach außen zählt dann nicht
  if (req.rails.includes(5)) {
    const direct = src !== 'battery' && req.power.vMax <= LIMITS.ldoDirectMax
    if (!has('buck5v')) item(direct, '5-V-Versorgung')
    else item(mcu && !req.railCurrent || has('j_out'), '5-V-Versorgung', 'Regler im Plan, aber kein Anschluss mit +5 V nach außen')
  }
  if (!mcu && req.rails.includes(3.3) && (!has('usbuart') || /3[.,]3\s*-?\s*v/i.test(req.summary))) item(has('ldo3v3', 'buck3v3', 'ldo3v3_lp', 'buckboost3v3'), '3,3-V-Versorgung')
  if (f.has('wifi')) item(mcu && !!ctl?.radio && has(mcuBlock), 'WLAN/Bluetooth', 'braucht einen Mikrocontroller mit Funk')
  if (f.has('usb-serial')) item(mcu && ctl?.usb ? has(mcuBlock) : has('usbuart'), 'USB-Seriell')
  if (f.has('can')) item(has('can'), 'CAN-Bus')
  if (f.has('rs485')) item(has('rs485'), 'RS-485')
  if (f.has('i2c')) item(has('i2c'), 'I²C-Anschluss')
  if (f.has('lipo')) item(has('lipo'), 'Li-Ion-Laderegler')
  if (f.has('crystal')) item(isAvailable(req.mcu) ? has(mcuBlock) : has('crystal'), 'Quarz')
  if (f.has('led')) { const k = n('led'); item(k >= req.counts.led, `${req.counts.led} Status-LED${req.counts.led === 1 ? '' : 's'}`, `${k} im Plan`) }
  if (f.has('load')) {
    const rel = req.relayAmps !== undefined, k = rel ? n('relay') : n('lowside') + n('highside')
    item(k >= req.counts.load, rel ? `${req.counts.load} Relais auf der Platine` : `${req.counts.load} Lastausg${req.counts.load === 1 ? 'ang' : 'änge'}`, `${k} im Plan`)
    // gewünschte Schaltseite: Plus schalten zählt nur mit einem High-Side-Baustein; ein mit Zustimmung ersetzter Wunsch bleibt offen
    if (req.switchSide === 'high' && !rel) item(n('highside') >= req.counts.load, 'Lasten am Plus geschaltet (High-Side)', LOAD_SWITCH.high ? 'nicht im Plan' : 'fehlt im Baukasten')
    if (req.switchWish === 'high' && req.switchSide !== 'high') open.push('Lasten am Plus geschaltet (High-Side) (fehlt im Baukasten, stattdessen wird Minus geschaltet)')
    if (req.loadCurrentWish !== undefined && req.loadCurrentWish > (req.loadCurrent ?? 0)) open.push(`${String(req.loadCurrentWish).replace('.', ',')} A je Lastausgang (fehlt im Baukasten, gebaut für höchstens ${String(req.loadCurrent ?? 0.5).replace('.', ',')} A)`)
  }
  if (req.esc) { const k = Array.from({ length: req.esc }, (_, i) => n(`j_esc${i + 1}`)).reduce((s, v) => s + v, 0); item(k >= req.esc, `${req.esc} ESC-Anschl${req.esc === 1 ? 'uss' : 'üsse'}`, `${k} im Plan`) }
  if (f.has('motor')) { const k = 2 * n('motor') + n('motor_1') + n('motor_hv') + n('motor_big') + n('motor_ls'); item(k >= req.counts.motor, `${req.counts.motor} DC-Motor${req.counts.motor === 1 ? '' : 'en'}`, k ? `${k} im Plan` : 'Motortreiber nicht eingesetzt') }
  if (x.has('protect')) item(has('protect'), 'Eingangsschutz')
  if (x.has('vsense')) item(has('vsense'), 'Spannungsmessung')
  if (x.has('pwrled')) item(has('pwrled'), 'Betriebs-LED')
  if (x.has('button')) { const k = n('button'), w = req.counts.button ?? 1; item(k >= w, `${w} Taster`, `${k} im Plan`) }
  if (x.has('signal')) item(has('signal'), 'Signaleingang')
  if (x.has('preamp')) item(has('preamp'), 'Vorverstärker')
  if (x.has('sma')) item(has('sma'), 'SMA-Buchse')
  if (x.has('inputs')) { const k = n('input'), w = req.counts.input ?? 4; item(k >= w, `${w} Optokoppler-Eingänge`, `${k} im Plan`) }
  if (x.has('busprotect')) item(has('busprotect'), 'Busschutz')
  if (x.has('env')) item(has('env'), 'Klimasensor auf der Platine')
  if (x.has('imu')) item(has('imu'), 'Lagesensor auf der Platine')
  if (x.has('oled')) item(has('j_oled'), 'Anschluss für das OLED')
  if (x.has('sd')) item(has('sdcard'), 'SD-Karte')
  if (x.has('isense')) item(has('isense'), 'Strommessung')
  if (x.has('rfid')) item(has('rfid'), 'RFID-/NFC-Anschluss')
  if (x.has('pixel')) { const w = req.counts.strip ?? 1, k = n('ledstrip'); item(k >= w, w === 1 ? 'Ausgang für adressierbare LEDs' : `${w} Ausgänge für adressierbare LEDs`, w === 1 ? undefined : `${k} im Plan`) }
  for (const id of IO_IDS) if (x.has(id)) { const w = ioCount(req, id), k = n(id); item(k >= w, w === 1 ? IO_NAMES[id][0] : `${w} ${IO_NAMES[id][1]}`, k || w > 1 ? `${k} im Plan` : undefined) }
  // Sensoren selbst baut der Entwurf nicht – es zählt, ob ein passender Anschluss im Plan steckt: Messfühler brauchen den
  // I²C-Stecker; schaltende Sensoren und ein „Sensoreingang" sind auch mit Optokoppler- oder Signaleingang umgesetzt
  const sw = sensorWishes(req.summary), ext = '(der Sensor selbst sitzt nicht auf der Platine)'
  const viaI2c = f.has('i2c') && has('i2c'), viaIn = x.has('inputs') && has('input'), viaSig = x.has('signal') && has('signal')
  const sens = new Set<string>(), gaps = new Set<string>()
  // DS18B20 (1-Wire) und DHT11/22 haben kein I²C – am I²C-Stecker laufen sie nicht
  const wire = /\bds18[bs]20\b|\bdht\s?\d\d\b|\b1-?wire\b/i.exec(req.summary)
  if (sw.bus && wire) gaps.add(`${wire[0].toUpperCase()} (braucht eine eigene Datenleitung mit Pull-up, die fehlt im Baukasten; am I²C-Stecker läuft er nicht)`)
  else if (sw.bus && (has('ana_in') && (!climateProbe(req.summary) || /analog|bodenfeucht|0\s*-\s*(?:5|10)\s*v/i.test(req.summary)) || has('ntc_in'))) { /* eigener Eingang, oben gezählt */ }
  else if (sw.bus && (has('env') || has('imu'))) { /* sitzt auf der Platine, oben gezählt */ }
  // Ein Stecker ist kein Sensor: Als umgesetzt zählt er nur, wenn der Auftrag selbst einen Anschluss verlangt
  else if (sw.bus) { if (viaI2c && plugAsked(req.summary)) sens.add(`Sensor über den I²C-Stecker ${ext}`); else if (viaI2c && (req.sensorPlug || !climateProbe(req.summary))) assumed.push(PLUG_ONLY); else if (viaI2c) gaps.add('Sensor auf der Platine (geplant ist nur der I²C-Anschluss; für Temperatur, Feuchte und Luftdruck gibt es den BME280)'); else gaps.add('Sensor (kein passender Anschluss eingeplant – Messfühler gehen nur über den I²C-Stecker)') }
  if (sw.input) {
    if (viaIn || viaSig) sens.add(`Sensor ${viaIn ? 'an den Optokoppler-Eingängen' : 'am Signaleingang'} ${ext}`)
    else if (viaI2c) { if (plugAsked(req.summary)) sens.add(`Sensor über den I²C-Stecker ${ext}`); else if (!assumed.includes(PLUG_ONLY)) assumed.push(PLUG_ONLY) }
    else gaps.add('Sensor (kein Eingang eingeplant – möglich sind Optokoppler-Eingänge, der Signaleingang oder der I²C-Stecker)')
  }
  done.push(...sens); open.push(...gaps)
  if (req.acInput !== undefined) open.push('Versorgung mit Wechselspannung (Gleichrichter fehlt im Baukasten)')
  for (const m of req.missing ?? []) open.push(`${missingLabel(m)} (fehlt im Baukasten)`)
  for (const m of dropped) if (!req.missing?.includes(m)) open.push(`${missingLabel(m)} (${/höchstens (\d+)/.exec(m) ? `gebaut werden nur ${/höchstens (\d+)/.exec(m)![1]}, mehr setzt der Baukasten nicht` : 'fehlt im Baukasten, weggelassen'})`)
  const total = done.length + open.length + assumed.length
  return { done, open, ...(assumed.length ? { assumed } : {}), covered: done.length, total, complete: open.length === 0, text: `Auftrag abgedeckt: ${done.length} von ${total}` + (assumed.length ? `, ${assumed.length} angenommen` : '') + (open.length ? ` – nicht umgesetzt: ${open.join('; ')}` : '') }
}
/** Stichworte der offenen Punkte ohne Klammerzusatz – für kurze Meldungen („fehlt: SD-Karte, Sensor"). */
export const coverageGaps = (c: Pick<Coverage, 'open'>): string => c.open.map(o => o.replace(/\s*\(.*$/, '')).join(', ')
