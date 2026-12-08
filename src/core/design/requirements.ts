// Anforderungen an einen Entwurf: was die Platine können soll, in einer festen Form, mit der die Architektur (plan.ts)
// deterministisch arbeiten kann. Quelle ist entweder die strukturierte Ausgabe eines Sprachmodells (REQUIREMENTS_SCHEMA,
// danach coerceRequirements) oder der Stichwort-Parser hier als Rückfall – kleine lokale Modelle liefern nicht immer
// sauberes JSON. Was nicht sicher erkannt ist, fragt der Ablauf über openQuestions nach, statt still zu raten.

import { availableControllers, availableText, controllerById, controllerFromValue, controllerShort, controllerSpec, DEFAULT_MCU, findController, isAvailable, MCU_IDS, MCU_NONE as NO_MCU } from './controllers'
import { F_PWM, highSideDesign, highSideMaxAmps, PFET } from './loads'

export type PowerSource = 'usb' | 'dc' | 'battery'
/** Lastschalter gegen Masse (low: N-MOSFET schaltet Minus) oder gegen Plus (high: P-MOSFET schaltet Plus, Lasten an gemeinsamer Masse) */
export type SwitchSide = 'low' | 'high'
export type Feature = 'wifi' | 'usb-serial' | 'can' | 'rs485' | 'i2c' | 'motor' | 'led' | 'load' | 'lipo' | 'crystal'
/**
 * Ergänzungen: Teilschaltungen, die der Entwurf von sich aus vorschlägt (suggest.ts) oder die der Nutzer ausdrücklich nennt.
 * protect = Sicherung und TVS am Eingang, vsense = Eingangsspannung am ADC, pwrled = Betriebs-LED, button = Taster,
 * signal = Signaleingang mit Schmitt-Trigger (Frequenz, Impulse), preamp = Vorverstärker davor, sma = SMA-Buchse für den
 * Signaleingang, inputs = Eingänge für 24-V-/12-V-Signale über Optokoppler, busprotect = TVS an CAN/RS-485.
 */
export type Extra = 'protect' | 'vsense' | 'pwrled' | 'button' | 'signal' | 'preamp' | 'sma' | 'inputs' | 'busprotect'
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
  counts: { led: number; load: number; motor: number; input?: number; button?: number }
  loadCurrent?: number               // A je Lastausgang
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
  /** Strom je Motor (A), wenn der Auftrag ihn nennt – geprüft gegen den Motortreiber (LIMITS.drv8833A) */
  motorCurrent?: number
  board: { w?: number; h?: number; layers?: 2 | 4 }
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
export const EXTRAS: Extra[] = ['protect', 'vsense', 'pwrled', 'button', 'signal', 'preamp', 'sma', 'inputs', 'busprotect']
/** Höchstzahlen der Ergänzungen mit Anzahl: Eingänge auf einer Klemme (8 + gemeinsamer Bezug), Taster */
export const INPUT_MAX = 8, BUTTON_MAX = 4
/** Grenzen der Bausteine (Datenblatt), gegen die Spannungen geprüft werden. */
export const LIMITS = {
  buck3v3: [3.8, 32], buck5v: [5.5, 32], drv8833: [2.7, 10.8], ams1117Max: 15, ldoDirectMax: 5.5,
  revpolVgs: 12, revpolVds: 30, lowsideA: 3, mcp73831Max: 6, cell: [3.0, 4.2],
  // Ströme (A, dauerhaft): Verpolschutz AO3401A im SOT-23 (4 A bei 25 °C, warm rund 3 A), USB-C ohne PD höchstens 3 A,
  // Schaltregler AP63203/AP63205 je 2 A, AMS1117 1 A, AP2112K 0,6 A; DRV8833 1,5 A Dauerstrom je H-Brücke (Spitze 2 A)
  revpolA: 3, usbA: 3, buckA: 2, ams1117A: 1, ap2112A: 0.6, drv8833A: 1.5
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
  return LIMITS.lowsideA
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
  if (x.has('button')) counts.button = clamp(Math.round(counts.button || 1), 1, BUTTON_MAX); else delete counts.button
  if (mcu !== NO_MCU || ['can', 'rs485', 'i2c'].some(k => f.has(k as Feature)) || ['vsense', 'pwrled', 'button', 'signal', 'inputs'].some(k => x.has(k as Extra))) rails.add(3.3)
  const out: Requirements = { ...r, mcu, counts, features: FEATURES.filter(k => f.has(k)), rails: [...rails].sort((a, b) => b - a) }
  if (x.size) out.extras = EXTRAS.filter(k => x.has(k)); else delete out.extras
  // ersetzte Wünsche gelten nur, solange wirklich etwas anderes gebaut wird; Schaltseite und PWM gehören zu Lasten
  if (out.mcuWish === undefined || out.mcuWish === out.mcu) delete out.mcuWish
  if (!f.has('load')) { delete out.switchSide; delete out.switchWish; delete out.pwm; delete out.loadCurrentWish }
  if (out.loadCurrentWish !== undefined && !(out.loadCurrentWish > (out.loadCurrent ?? 0))) delete out.loadCurrentWish
  if (out.switchWish === undefined || out.switchWish === (out.switchSide ?? 'low')) delete out.switchWish
  if (!out.pwm) delete out.pwm
  if (!f.has('motor') || !(out.motorCurrent! > 0)) delete out.motorCurrent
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

const WORDS: Record<string, number> = { ein: 1, eine: 1, einen: 1, einem: 1, einer: 1, zwei: 2, zwo: 2, zwa: 2, drei: 3, vier: 4, fünf: 5, sechs: 6, sieben: 7, acht: 8, neun: 9, zehn: 10, elf: 11, zwölf: 12, dutzend: 12, one: 1, a: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, ten: 10, twelve: 12, dozen: 12, single: 1, dual: 2 }
const NUM = `(\\d+|${Object.keys(WORDS).join('|')})`
const toNum = (s: string) => /^\d+$/.test(s) ? parseInt(s, 10) : WORDS[s.toLowerCase()] ?? NaN
/** Höchstzahlen je Art – wie bei applyAnswer; was darüber liegt, ist eher eine verlesene Zahl als ein Wunsch. */
const COUNT_MAX = 16
/** Eine Zahl mit Einheit dahinter ist eine Größe, keine Anzahl („12 V Motor", „24V Relais", „2 A Last", „1,5 A"). */
const NOT_UNIT = `(?![.,]\\d)(?!\\s*-?\\s*(?:v|volt|a|ma|mah|ah|amp\\w*|w|watt|mw|kw|mm|cm|m|hz|khz|mhz|°c?|%|nm|rpm|u/min|ω|ohm|k)(?![a-zäöüß]))`
/** Anzahl vor einem Stichwort („2 Relais", „zwei DC-Motoren", „3 status LEDs", „4-Kanal-Relais"). */
function countBefore(t: string, key: string, how?: { word: boolean }): number | undefined {
  const m = new RegExp(`(?:^|[^\\w.,])${NUM}${NOT_UNIT}\\s*(?:x\\s*|-?kanal-?\\s*|-?fach-?\\s*)?(?:[a-zäöüß]+[\\s-]+)?(?:dc-?|status-?)?(?:${key})`, 'i').exec(t)
  if (!m) return undefined
  if (how) how.word = !/^\d+$/.test(m[1])
  const n = toNum(m[1])
  return Number.isFinite(n) && n > 0 ? Math.min(n, COUNT_MAX) : undefined
}

/** Der Text beschreibt einen Spannungsregler bzw. eine reine Versorgungsplatine („5-V-Regler", „Step-down", „DC/DC"). */
const REGULATOR_RE = /spannungsregler|festspannungsregler|längsregler|schaltregler|linearregler|\d\s*-?\s*v(?:olt)?[\s-]*regler|step-?down|abwärtswandler|abwärtsregler|spannungswandler|dc[-/]dc|versorgungsplatine|stromversorgungsplatine|netzteilplatine/
/** Reglerwort unmittelbar vor einer Spannung („Spannungsregler 5 V", „Step-down-Regler für 5 V", „DC/DC-Wandler auf 5 V") – nur Spannungsregler, kein „Drehzahlregler". */
const REG_BEFORE = /(?:(?<![a-zäöüß-])regler|(?:spannungs|festspannungs|fest|längs|schalt|linear|abwärts|step-?down-?)regler|step-?down(?:-?(?:wandler|converter|modul))?|abwärtswandler|spannungswandler|dc[-/]dc(?:-?(?:wandler|converter|modul))?|\bldo|\bbuck(?:-?(?:wandler|converter|regler))?|voltage\s+regulator|(?<![a-z-])regulator)s?[\s:,(-]*(?:(?:mit|für|auf|with|for|to)\s+)?(?:(?:einer|einem|eine|den|die|an?)\s+)?(?:ausgangsspannung\s+(?:von\s+)?|output\s+(?:of\s+)?)?$/
/** Allein stehendes Reglerwort kurz vor „auf N V" („Regler auf 5 V", „heruntergeregelt auf 5 V") – ohne dass der Text eine Versorgungsplatine beschreibt. */
const REG_NEAR = /(?<![a-zäöüß-])(?:regler|geregelt\w*|regeln|(?:he)?runter\w*|herab\w*|reduzier\w*|wandler|gewandelt|wandeln)\s+(?:[\wäöüß-]+\s+){0,2}auf\s+$/
/** Quelle direkt hinter der Spannung („Regler mit 12 V Netzteil"): dann ist sie der Eingang, nicht der Reglerausgang. */
const SOURCE_AFTER = /^[\s-]*(?:netzteil|steckernetzteil|versorg\w*|akku|batterie|battery|supply|bordnetz|hutschiene|eingang|input)/
/** So weit darf das Motor-Stichwort von einer Spannung entfernt sein, damit sie als Motorspannung gilt (Zeichen). */
const MOTOR_NEAR = 40
/** Ergänzungen, die Steuersignale brauchen – mit ihnen ist eine Platine keine reine Versorgungsplatine. */
const MCU_EXTRAS: Extra[] = ['vsense', 'button', 'signal', 'inputs', 'preamp', 'sma']
const POWER_CUE = /netzteil|versorgung|versorgt|speisung|eingang|supply|input|powered|power|akku|batterie|battery|hutschiene|bordnetz|dc[- ]?buchse|stecker/gi
const MOTOR_CUE = /[a-zäöüß-]*motor\w*/gi
const BATTERY_RE = /akku|batterie|battery|li-?ion|li-?po|lipo|18650|zelle\b|cell\b/i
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

/** Verneinung vor oder nach einer Fundstelle: „kein CAN", „ohne Status-LED", „WLAN brauche ich nicht", „no WiFi needed". */
const NEG_BEFORE = /(?:^|[^\wäöüß])(?:kein\w*|ohne|no|without|nicht|weder)\s+(?:[\wäöüß-]+\s+){0,2}[\wäöüß-]*$/
const NEG_AFTER = /^[^.,;!?]{0,25}?(?:nicht\s+(?:nötig|notwendig|gebraucht|erforderlich|benötigt|gewünscht)|brauch\w*\s+(?:ich\s+|es\s+|wir\s+)?(?:\w+\s+)?nicht|not\s+(?:needed|required)|unnötig|überflüssig)/
/** Gegensatz im Satz („kein ESP32 sondern ESP8266", „nicht Minus, lieber Plus"): Eine Verneinung davor gilt dahinter nicht mehr. */
const CONTRAST = /^.*(?:\bsondern|\blieber|\bstattdessen|\bdafür|\baber|\bnimm|\bbut|\binstead|\brather)\b/
/** Kommt das Stichwort mindestens einmal unverneint vor? */
function present(t: string, src: string): boolean {
  for (const m of t.matchAll(new RegExp(src, 'g'))) {
    const a = m.index!, b = a + m[0].length
    if (!NEG_BEFORE.test(t.slice(Math.max(0, a - 40), a).replace(/\n/g, ' ').replace(CONTRAST, '')) && !NEG_AFTER.test(t.slice(b, b + 50))) return true
  }
  return false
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
const RASPI = 'raspberry[- ]?pi(?![- ]?pico)\\w*|\\braspi\\b|\\brpi\\b'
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
const WLAN = 'wlan|w-lan|wi-?fi|wireless[- ]?lan'
/** Was der Baukasten noch nicht hat: Stichwort → Satz für den Nutzer. */
const MISSING: [string, string][] = [
  ['\\b(?:230|400|110|120|240)\\s*-?\\s*v(?:olt)?\\b(?!\\s*dc)|\\b(?:230|400)\\s*v\\s*ac|netzspannung|steckdose|schuko|\\bmains\\b|\\bac[- ]netz|drehstrom|kraftstrom|starkstrom', 'Netzspannung (230/400 V): Netzteilmodul, Relais/Schütz-Ansteuerung, Netzklemmen und Kriech-/Luftstrecken fehlen im Baukasten noch – die Netzseite kann der Entwurf so nicht bauen.'],
  ['schrittmotor|stepper|\\bnema\\s?\\d+', 'Schrittmotoren: Im Baukasten gibt es nur H-Brücken für DC-Motoren (DRV8833), noch keinen Schrittmotortreiber.'],
  ['\\bbldc\\b|brushless|bürstenlos|\\besc\\b|(?:3|drei)[- ]?phasen', 'Bürstenlose Motoren (BLDC/ESC): Ein Drei-Phasen-Treiber fehlt im Baukasten noch.'],
  // „Verstärker" allein ist kein Audio (einen Vorverstärker für Messsignale gibt es) – nur mit Lautsprecher, Audio, Endstufe
  ['lautsprecher|\\bspeakers?\\b|\\baudio\\w*|class[- ]?d\\b|endstufe|(?:nf|audio|kopfhörer|musik|lautsprecher|hifi)[- ]?verstärker|(?:verstärker|amplifier)\\s+(?:für|for)\\s+(?:musik|music|lautsprecher|boxen|kopfhörer)|\\bboxen\\b', 'Audio: Ein Verstärker für Lautsprecher fehlt im Baukasten noch.'],
  ['kamera|\\bcamera\\b', 'Kamera: Ein Kameraanschluss fehlt im Baukasten noch.'],
  ['\\bdisplay\\b|\\boled\\b|\\blcd\\b|\\btft\\b|bildschirm|touchscreen', 'Display: Ein Displayanschluss fehlt im Baukasten noch (ein I²C-OLED geht über den I²C-Stecker).'],
  // Analoge Signale (0–10 V, 4–20 mA, „analoge Eingänge") sind keine Optokoppler-Eingänge – einen Baustein dafür gibt es nicht
  [ANALOG_KEY, 'Analoge Ein-/Ausgänge (0–10 V, 4–20 mA, Analogsignale): Spannungsteiler, Schutz und Bürde dafür fehlen im Baukasten noch – die ADC-Pins des ESP32 vertragen nur 0–3,3 V.'],
  // Häufige Wünsche, für die es keinen Baustein gibt: nennen und anhalten, statt sie still wegzulassen. Bewusst eine feste
  // Liste mit Wortgrenzen (kein Raten aus beliebigen Hauptwörtern); verneint („ohne SD-Karte") schlägt nichts an.
  ['\\b(?:micro[- ]?)?sd[- ]?(?:karten?|cards?|slot|kartenslot|kartenleser|kartenhalter)\\b|\\bmicro[- ]?sd\\b|\\bsdcard\\b|\\btf[- ]?(?:karten?|cards?)\\b|speicherkarte\\w*', 'SD-Karte: Ein Kartenhalter (microSD an SPI) fehlt im Baukasten noch – Daten bleiben bisher im Flash des ESP32-S3 oder gehen über WLAN/USB hinaus.'],
  ['\\bethernet\\b|(?<!\\bw-)(?<!wireless[ -])\\blan\\b|\\brj-?45\\b|\\bpoe\\b|netzwerkbuchse\\w*|netzwerkkabel\\w*|\\bw5500\\b|\\blan8720\\w*', 'Ethernet/LAN: PHY und RJ45-Buchse fehlen im Baukasten noch – ins Netz geht es nur über WLAN.'],
  ['solar\\w*|photovolta\\w*|\\bpv[- ]?modul\\w*|\\bmppt\\b', 'Solar: Ein Solarladeregler fehlt im Baukasten noch – die Zelle wird nur aus 5 V (USB) geladen.'],
  ['\\be-?paper\\b|\\be-?ink\\b', 'E-Paper: Ein Anschluss für ein E-Paper-Display (SPI) fehlt im Baukasten noch.'],
  // Aufsteckplatinen: Der Rechner darunter ist nur das Zielgerät – was fehlt, sind seine Steckleisten
  ['\\bshields?\\b|aufsteckplatine\\w*|aufsteckboard\\w*|\\bp?hat\\s+(?:für|for)\\s+(?:(?:den|einen|the|a)\\s+)?(?:raspberry|raspi\\b|rpi\\b|pi\\b)', 'Aufsteckplatine (Shield, HAT): Die Steckleisten im Raster von Arduino oder Raspberry Pi fehlen im Baukasten – der Entwurf baut nur eine eigenständige Platine.'],
  [RASPI, 'Raspberry Pi: Ein Einplatinenrechner und seine 40-polige Steckleiste fehlen im Baukasten – als Steuerung gibt es Mikrocontroller (ESP32, ESP8266, Raspberry Pi Pico, ATmega328P).'],
  ['\\b(?:ne|lm|tlc|icm)[- ]?555\\w*|\\b555(?:er)?[- ]?(?:timer|schaltung|ic)\\b|\\btimer-?ic\\b|multivibrator\\w*|kippstufe\\w*|\\bflip-?flops?\\b|logikgatter\\w*|schieberegister\\w*', 'Timer- und Logikschaltungen (NE555, Kippstufen, Logik-ICs): Solche Bausteine fehlen im Baukasten – Zeitabläufe macht hier die Firmware des ESP32-S3.'],
  ['transistorstufe\\w*|transistorschaltung\\w*|transistorverstärker\\w*|(?:\\d+|zwei|drei|vier)\\s+transistoren\\b|darlington\\w*', 'Transistorstufen: Diskrete Transistorschaltungen fehlen im Baukasten – Lasten schaltet der fertige Lastschalter (N-MOSFET mit Freilaufdiode).'],
  ['\\blora(?:wan)?\\b|\\bsx12[67]\\d\\w*|\\brfm9\\d\\w*', 'LoRa: Ein LoRa-Funkmodul fehlt im Baukasten noch – Funk gibt es nur als WLAN/Bluetooth der Controller (ESP32, ESP8266, Pico W).'],
  ['\\bgps\\b|\\bgnss\\b|\\bneo-?[678]m\\b', 'GPS: Ein GPS-/GNSS-Empfänger fehlt im Baukasten noch.'],
  ['\\brfid\\b|\\bnfc\\b|\\brc522\\b|\\bpn532\\b', 'RFID/NFC: Ein Lesemodul fehlt im Baukasten noch.']
]
/**
 * „Fehlt im Baukasten" in einem (kleingeschriebenen) Text: found = unverneint genannt; skipped = genannt, aber bewusst
 * nicht gemeldet (verneint, Zielgerät statt Controller, I²C-OLED am I²C-Stecker).
 */
function missingIn(t: string): { found: string[]; skipped: string[] } {
  const th = noTarget(t)
  const hit = MISSING.filter(([re]) => present(re === RASPI ? th : t, re)).map(([, text]) => text)
  // Ein I²C-OLED passt an den I²C-Stecker; ein E-Paper hat seinen eigenen Satz
  const found = hit.filter(m => !(m.startsWith('Display') && (/i2c|i²c/.test(t) || hit.some(x => x.startsWith('E-Paper')))))
  const skipped = MISSING.filter(([re, text]) => !found.includes(text) && new RegExp(re).test(t)).map(([, text]) => text)
  return { found, skipped }
}
/** Dimmer und PWM-Lastausgänge („PWM-Dimmer", „dimmbar", „4 PWM-Kanäle", „6 A pro Strang") – Lasten, auch ohne Relais oder Lampe im Text. */
const DIMMER_KEY = '\\bdimm\\w*|\\bpwm[- ]?(?:kan[aä]l\\w*|ausg[aä]ng\\w*|outputs?|channels?|treiber\\w*|steller\\w*|endstufe\\w*)|(?:pro|je)\\s+str[aä]ng\\b|led[- ]?str[aä]ng\\w*|(?:low|high)[- ]?side|\\brgbw?[- ]?(?:controller|steuerung|treiber|dimmer)\\w*|mosfet[- ]?(?:ausg[aä]ng\\w*|schalter|kan[aä]l\\w*)'
/** PWM gewünscht: gedimmt oder geregelt statt nur geschaltet (nicht „PWM-Frequenz" eines Reglers allein – das Wort PWM oder Dimmen muss dastehen). */
const PWM_KEY = '\\bpwm\\b|\\bpwm-|\\bdimm\\w*|pulsweiten\\w*'
/** Plus schalten: High-Side, P-Kanal, „gemeinsame Masse" der Lasten, „schalte den Plus". */
const HIGH_SIDE = 'high[- ]?side|\\bp[- ]?(?:kanal|channel|ch\\b|fet|mos\\w*)|plus[- ]?(?:schalt\\w*|geschalt\\w*|seitig\\w*)|(?:schalt\\w*|geschaltet\\w*)\\s+(?:ich\\s+|wir\\s+|man\\s+)?(?:den\\s+|das\\s+|die\\s+)?plus\\b|plus\\s+(?:wird\\s+|soll\\s+)?(?:ge)?schalt\\w*|gemeinsame[rnms]?\\s+(?:masse|minus|gnd|ground)|(?:masse|minus|gnd|ground)\\s+(?:ist\\s+|sind\\s+)?gemeinsam|common[- ]?(?:ground|gnd|cathode)|gemeinsame[rnms]?\\s+kathode'
/** Minus schalten: Low-Side, N-Kanal, „gemeinsames Plus" der Lasten, „schalte Masse". */
const LOW_SIDE = 'low[- ]?side|\\bn[- ]?(?:kanal|channel|ch\\b|fet|mos\\w*)|(?:minus|masse)[- ]?(?:schalt\\w*|geschalt\\w*|seitig\\w*)|(?:schalt\\w*|geschaltet\\w*)\\s+(?:ich\\s+|wir\\s+|man\\s+)?(?:den\\s+|das\\s+|die\\s+)?(?:minus|masse)\\b|gemeinsame[rnms]?\\s+plus|\\bplus\\s+(?:ist\\s+|sind\\s+)?gemeinsam|common[- ]?anode|gemeinsame[rnms]?\\s+anode'
/** Schaltseite, die ein (klein geschriebener) Text nennt: high vor low, weil „gemeinsame Masse" eindeutiger ist als ein Bauteilwort. */
export function namedSwitchSide(t: string): SwitchSide | undefined {
  const hi = present(t, HIGH_SIDE), lo = present(t, LOW_SIDE)
  return hi && !lo ? 'high' : lo && !hi ? 'low' : undefined
}
/** „Lauflicht", „Blinklicht": Anzeigen aus LEDs, keine geschaltete Last. */
export const SHOW_LIGHT = '[a-zäöüß-]*(?:lauf|blink|blitz|flacker)licht\\w*'
/** Sensor-Wunsch im Text („Temperatursensor", „BME280", „Wetterstation") – Sensoren selbst baut der Entwurf nicht, es gibt nur den I²C-Stecker. */
const SENSOR_KEY = '[a-zäöüß-]*sensor\\w*|[a-zäöüß-]*fühler\\w*|\\bbm[ep]\\d{3}\\b|\\bsht\\d\\d\\w*|\\bds18b20\\b|\\bdht\\d\\d\\b|\\bmpu-?\\d{4}\\b|thermometer\\w*|hygrometer\\w*|barometer\\w*|temperaturlogger\\w*|datenlogger\\w*|temperatur(?:mess|erfass|überwach)\\w*|feuchtemess\\w*|wetterstation\\w*'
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
    if (NEG_BEFORE.test(t.slice(Math.max(0, a - 40), a)) || NEG_AFTER.test(t.slice(b, b + 50))) continue
    const atInput = /(?:eingäng\w*|eingang\w*|inputs?)\s+(?:für|mit|von|for)\s+(?:[\wäöüß-]+\s+){0,2}$/.test(t.slice(Math.max(0, a - 50), a))
      || /^\s+(?:am|an|auf)\s+(?:[\wäöüß-]+\s+){0,2}[\wäöüß-]*eing[aä]ng/.test(t.slice(b, b + 50))
    if (SWITCH_SENSOR.test(m[0]) || atInput) out.input = true; else out.bus = true
  }
  return out
}
/** Stichwort eines „fehlt im Baukasten"-Satzes: der Teil vor dem Doppelpunkt („SD-Karte"), ohne Klammerzusatz. */
export const missingLabel = (m: string): string => (m.split(':')[0] ?? m).replace(/\s*\(.*$/, '').trim().slice(0, 60) || m.slice(0, 60)

/**
 * Liest die Anforderungen aus einem Satz (deutsch oder englisch). known nennt die Felder, die sicher erkannt sind –
 * alle anderen stehen auf Vorgabewerten, und openQuestions fragt die nötigen davon nach.
 */
export function parseRequirements(text: string): { req: Requirements; known: string[] } {
  // Tippfehler in Fachwörtern vorab geradeziehen; der Satz des Nutzers bleibt als summary unverändert
  // Pufferbatterie der Uhr gleich lang ausblenden (die Stellen in raw und t müssen zueinander passen, siehe CAN)
  const raw = fixTypos(text.trim()).text, t = raw.toLowerCase().replace(BACKUP_CELL, m => ' '.repeat(m.length))
  const r = defaultRequirements(text.trim())
  const known = new Set<string>()
  const f = new Set<Feature>()
  // Text für Anzahlen: „ein Dutzend" = 12, „ein paar"/„einige" ist keine Anzahl (sonst würde aus „ein" eine 1)
  const tc = t.replace(/\b(?:ein(?:em|es)?|a)\s+(dutzend|dozen)\b/g, '12').replace(/\b(?:ein|a)\s+(?:paar|bisschen|few|couple(?:\s+of)?)\b|\beinige\b|\bmehrere\b|\bseveral\b/g, 'paar')
  const miss = missingIn(t).found
  if (miss.length) r.missing = miss

  // Name: der Anfang bis zum ersten „mit/with/für" oder Satzzeichen – kurz genug für einen Dateinamen
  const words = raw.split(/[,.;:!?]|\s(?:mit|with|für|for|und|and)\s/i)[0].trim().split(/\s+/)
  const cut = words.findIndex((w, i) => i > 0 && /^\d/.test(w))   // „Motorsteuerung 2 DC-Motoren" → „Motorsteuerung"
  const head = words.slice(0, Math.min(4, cut > 0 ? cut : 4)).join(' ')
  if (head) { r.name = head.slice(0, 40); known.add('name') }

  // Mikrocontroller
  if (/ohne\s+(mikro)?controller|ohne\s+(mcu|prozessor|µc)|kein(en)?\s+(mikro)?(controller|prozessor|mcu|µc)|rein(e)?\s+hardware|nur\s+hardware|without\s+(an?\s+)?(mcu|micro-?controller|processor)|no\s+(mcu|micro-?controller|processor)/.test(t)) { r.mcu = 'none'; known.add('mcu') }
  // ausdrücklich genannter Controller (Katalog): gilt, auch wenn es dafür noch keinen Baustein gibt – die Prüfung hält dann
  // an und fragt nach, statt still den ESP32-S3 zu bauen. Zielgeräte („für den Arduino Uno") und Verneintes zählen nicht.
  else if (namedController(t)) { r.mcu = namedController(t)!; known.add('mcu') }
  // allgemeine Stichwörter („ESP32" ohne Variante, „Mikrocontroller", „Steuerung", WLAN …): die Vorgabe. „Arduino" ohne Typ
  // und ESP32-Varianten ohne Baustein stehen im Katalog (nicht baubar → Rückfrage) und landen deshalb nie hier.
  else if (new RegExp(`esp[- ]?32|\\besp\\b|mikrocontroller|micro-?controller|\\bmcu\\b|controller|steuerung|${WLAN}|bluetooth|\\bble\\b|\\biot\\b|firmware|handy|smartphone|\\bapp\\b|heimnetz`).test(noTarget(t).replace(/\barduino\w*/g, ' '))) { r.mcu = 'esp32s3'; known.add('mcu') }

  // Funktionen
  // „Funk", „Funkmodul" – aber nicht „Funktion", „funktioniert", „Funktionen"
  if (present(t, WLAN + '|bluetooth|\\bble\\b|\\bfunk(?!tion)|wireless|\\biot\\b|handy|smartphone|\\bapp\\b|heimnetz')) f.add('wifi')
  if (present(t, 'usb[- ]?(?:(?:to|zu|auf)[- ]?)?(?:seriell|serial|uart)|ch340|ftdi|cp210|uart[- ]?(?:bridge|br[üu]cke|wandler|adapter)')) f.add('usb-serial')
  // „can" ist im Englischen ein Hilfsverb: nur großgeschrieben oder mit Bus/Transceiver/TWAI
  const canAt = [...raw.matchAll(/\bCAN\b/g)].map(m => m.index!)
  if (canAt.some(a => !NEG_BEFORE.test(t.slice(Math.max(0, a - 40), a)) && !NEG_AFTER.test(t.slice(a + 3, a + 53))) || present(t, 'can[- ]?bus|canbus|\\btwai\\b|can[- ](?:schnittstelle|interface|transceiver|anschluss)')) f.add('can')
  if (present(t, 'rs-?485|modbus')) f.add('rs485')
  if (present(t, 'i2c|i²c|\\biic\\b|qwiic|stemma')) f.add('i2c')
  if (present(t, 'quarz|crystal|oszillator')) f.add('crystal')
  // DC-Motoren; Schrittmotoren und BLDC stehen unter „fehlt im Baukasten"
  const tm = t.replace(/schrittmotor\w*|stepper\w*|\bbldc[\w-]*|brushless[\w-]*/g, ' ')
  if (present(tm, 'motor|h-?br(?:ü|ue)cke|h-?bridge')) {
    f.add('motor')
    const n = countBefore(tc.replace(/schrittmotor\w*|stepper\w*/g, ' '), '[a-zäöüß-]*motor|antrieb')
    if (n) { r.counts.motor = n; known.add('counts.motor') }
  }
  // Lasten: Relais, Ventile, LED-Streifen … – alles, was ein Lastschalter gegen Masse schaltet
  // Jedes Stichwort mit Wortanfang: sonst träfe „loads" in „uploads", „last" in „Palast", „fan" in „infant"
  // Zusammensetzungen sind erlaubt, wo das Wort eindeutig ist („Dosierpumpe", „Gehäuselüfter", „Schützspule", „Ankerlicht")
  const LOAD_KEY = '(?:\\b(?:relais|relay|lastausg[aä]ng\\w*|lastschalter|last(en)?\\b|loads?\\b|valves?\\b|solenoids?\\b|fans?\\b|pumps?\\b|led[- ]?strips?\\b|heaters?\\b|lamps?\\b)|[a-zäöüß]*(?:ventil\\w*|l[üu]fter\\w*|pumpen?\\b|spulen?\\b|schütz\\w*|schuetz\\w*|summer\\b|strahler\\b|leuchten?\\b|heiz\\w*|lampen?\\b|licht(?:er)?\\b|t[üu]r[öo]ffner\\w*)|led[- ]?(?:streifen|leisten?|b[äa]nder|band)\\b|leuchtstreifen)'
  // „Lauflicht", „Blinklicht" sind Anzeigen aus LEDs, keine geschaltete Last („Licht schalten", „Rücklicht" bleiben Lasten)
  const noShow = (s: string) => s.replace(new RegExp(SHOW_LIGHT, 'g'), m => ' '.repeat(m.length))
  const tl = noShow(t), tcl = noShow(tc)
  // „Lichtsteuerung", „Beleuchtung" sind Lasten, zählen aber nicht als eigene Art neben den genannten Lampen
  // Dimmer und PWM-Ausgänge sind ebenfalls Lasten („PWM-Dimmer, 4 Kanäle, 6 A pro Strang") – wie „Lichtsteuerung" keine eigene Art
  // „2 Ausgänge je 1 A", „4 Schaltausgänge": Ausgänge mit Anzahl bzw. ausdrückliche Schalt-/Leistungsausgänge sind Lasten,
  // auch ohne Relais oder Lampe im Text – analoge Ausgänge (fehlen im Baukasten) und „5-V-Ausgang" (Schiene) nicht
  const OUT_KEY = '(?:last|schalt|leistungs|power-?|pwm-?)?ausg[aä]ng\\w*|\\boutputs\\b'
  const noAnalog = (s: string) => s.replace(new RegExp(ANALOG_KEY, 'g'), m => ' '.repeat(m.length))
  const outLoad = present(noAnalog(tl), '(?:schalt|leistungs)ausg[aä]ng\\w*') || (!!countBefore(noAnalog(tcl), OUT_KEY) && present(noAnalog(tl), OUT_KEY))
  if (present(tl, LOAD_KEY) || present(tl, 'lichtsteuerung\w*|beleuchtung\w*') || present(tl, DIMMER_KEY) || outLoad) {
    f.add('load')
    const how = { word: false }
    const n = countBefore(tcl, LOAD_KEY, how) ?? countBefore(tcl, '(?:last|schalt|leistungs|power-?|pwm-?)?ausg[aä]ng\\w*|(?:pwm-?|dimm(?:er)?-?)?kan[aä]le?n?\\b|channels?\\b|outputs?\\b|str[aä]ng(?:e|en)?\\b|zonen?\\b|dimmer\\b', how)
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
    const kinds = [...kindSet].some(k => !generic(k)) ? [...kindSet].filter(k => !generic(k)).length : kindSet.size
    r.counts.load = n && !(n === 1 && kinds > 1) ? n : Math.max(1, Math.min(kinds, COUNT_MAX))
    if (n && !(n === 1 && how.word)) known.add('counts.load')
    // Relaisspulen ziehen typisch 30–150 mA: dann ist die Stromfrage überflüssig
    if (/relais|relay/.test(t) && !/ventil|valve|pump|l[üu]fter|fan|heiz|heater|streifen|strip|solenoid/.test(t)) { r.loadCurrent = 0.2; known.add('loadCurrent') }
  }
  // Status-LEDs: ohne LED-Streifen und ohne Betriebs-LED (die ist die Ergänzung pwrled, keine Status-LED am GPIO)
  const noLed = (s: string) => s.replace(/led[- ]?(streifen|strips?|leisten?|b[äa]nder|band|strahler|dimmer\w*|str[aä]ng\w*|treiber\w*|beleuchtung\w*)/g, '').replace(PWRLED_RE, ' ')
  const leds = noLed(t), ledsC = noLed(tc)
  // Lauflicht/Blinklicht ohne das Wort „LED": trotzdem ein LED-Wunsch – die Anzahl steht dann nicht fest und wird nachgefragt
  const show = present(t, SHOW_LIGHT)
  if (present(leds, '\\bleds?\\b|\\bled-|leuchtdiode|status-?anzeige') || show) {
    f.add('led')
    const n = countBefore(ledsC, '\\bleds?\\b|\\bled-|leuchtdiode')
    r.counts.led = n ?? (/lauflicht/.test(t) && show ? 8 : /anzeige|display|indicator/.test(leds) ? 4 : 1)
    if (n) known.add('counts.led'); else if (show) known.add('ask:counts.led')
  }
  // Strom je Last: „je 2 A", „2A", „500 mA"
  for (const m of t.matchAll(/(\d+(?:[.,]\d+)?)\s*(ma|a|amp(?:ere)?)(?![a-zäöüß])/g)) {
    if (m[2] === 'ma' && num(m[1]) === 20 && inSignalRange(t, m.index!, /(?:^|[^\d.,])[04]\s*-\s*$/)) continue   // „4-20 mA" ist ein Signal, kein Laststrom
    const a = num(m[1]) / (m[2] === 'ma' ? 1000 : 1)
    if (!(a > 0 && a <= 50)) continue
    // Strom je Motor („2 Motoren je 6 A"): gehört zum Motor, wenn es keine Lasten gibt oder das Motor-Stichwort näher steht
    const at = m.index!, end = at + m[0].length
    const dMot = f.has('motor') ? nearest(t, MOTOR_CUE, at, end) : -1, dLoad = f.has('load') ? nearest(tl, new RegExp(LOAD_KEY + '|' + OUT_KEY, 'g'), at, end) : -1
    if (dMot >= 0 && (!f.has('load') || (dLoad < 0 ? dMot <= MOTOR_NEAR : dMot < dLoad))) { r.motorCurrent = r2(a); known.add('motorCurrent') }
    else if (f.has('load')) { r.loadCurrent = r2(a); known.add('loadCurrent') }
  }
  // Schaltseite und PWM der Lastausgänge: „gemeinsame Masse, also schalte ich den Plus", „P-Kanal", „Low-Side", „PWM-Dimmer"
  if (f.has('load')) {
    const side = namedSwitchSide(t)
    if (side) { r.switchSide = side; known.add('switchSide') }
    if (present(t, PWM_KEY)) { r.pwm = true; known.add('pwm') }
  }

  // Spannungen: Eingang, Motor oder gewünschte Schiene – je nach dem nächsten Stichwort
  // Kandidaten für den Eingang sammeln; gewählt wird der mit dem nächsten Versorgungs-Stichwort, ohne Stichwort der erste
  // („LED-Streifen 12 V, Netzteil 24 V" → 24 V)
  const vinCand: { v: number; lo?: number; dp: number; battery: boolean; at: number }[] = []
  const outMissing: number[] = [], railsNamed = new Set<number>()
  /** 5 V, die weder Eingang noch Motor-/Lastspannung noch erkennbar eine Schiene sind – am Ende wird danach gefragt */
  const loose5: { at: number; usb: boolean }[] = []
  const VOLT = /(\d+(?:[.,]\d+)?)\s*-?\s*(?:v|volt)(?![a-zäöüß])/g
  for (const m of t.matchAll(VOLT)) {   // auch „6-V-Motor"
    const v = num(m[1]), b = m.index! + m[0].length
    let a = m.index!
    if (!(v > 0 && v <= 60) || ((v === 5 || v === 10) && inSignalRange(t, a))) continue   // „0-10 V" ist ein Signalbereich, „0-24 V" nicht
    // Bereich („12-24 V", „9 bis 36 V", „12 V bis 24 V"): eine Angabe – die untere Grenze zählt nicht für sich
    const up = /^\s*(?:-|–|bis|to|\.{2,3}|…)\s*(\d+(?:[.,]\d+)?)\s*-?\s*v(?:olt)?(?![a-zäöüß])/.exec(t.slice(b, b + 20))
    if (up && v >= 2.5 && num(up[1]) > v && num(up[1]) <= 60) continue
    const rg = /(?<![\wäöüß.,])(\d+(?:[.,]\d+)?)\s*(?:v(?:olt)?)?\s*(?:-|–|bis|to|\.{2,3}|…)\s*$/.exec(t.slice(Math.max(0, a - 20), a))
    const lo = rg && num(rg[1]) >= 2.5 && num(rg[1]) < v ? num(rg[1]) : undefined
    if (lo !== undefined) a -= rg![0].length
    const ctx = t.slice(Math.max(0, a - 25), b + 25)
    const dp = nearest(t, POWER_CUE, a, b), dm = nearest(t, MOTOR_CUE, a, b)
    const pre = t.slice(Math.max(0, a - 48), a), post = t.slice(b, b + 24)
    // „von 12 V", „aus 12 V", „an 12 V", „12 V Eingang", „12 V auf 5 V": der Eingang – zählt wie ein nahes Versorgungs-Stichwort
    // (ein unmittelbar danebenstehendes „Netzteil 24 V" bleibt näher)
    // „9 V DC", „12 V Gleichspannung": eine Versorgungsangabe – außer es ist die Bauart des Verbrauchers („12-V-DC-Motor")
    const inCue = /(?:\bvon|\baus|\ban)\s+(?:(?:einem|einer|den|dem|der)\s+)?$/.test(pre) || /^[\s-]*(?:eingang\b|eingangsspannung|input\b)/.test(post)
      || /^[\s-]*(?:dc\b|gleichspannung|gleichstrom)(?![\s-]*(?:[a-zäöüß]*motor|getriebe|l[üu]fter|pumpe|fan|pump))/.test(post)
      || /^\s*(?:auf|nach|to)\s+\d+(?:[.,]\d+)?\s*-?\s*v(?:olt)?(?![a-zäöüß])/.test(post)
    // Ausgangsspannung eines Reglers: „5-V-Regler", „5 V Spannungsregler", „von 12 V auf 5 V", „Regler … auf 5 V",
    // „Spannungsregler 5 V", „Step-down-Regler für 5 V", „geregelte 5 V" – eine Schiene, nicht der Eingang und nie die
    // Motorspannung. Andere Spannungen als 3,3 V und 5 V kann kein Regler im Baukasten.
    const outCue = /^[\s-]*(?:(?:fest|längs|schalt|linear|spannungs)?regler|ausgangsspannung|geregelt|stabilisiert)/.test(post)
      || (/\bauf\s+$/.test(pre) && (/\d\s*-?\s*v(?:olt)?\s+auf\s+$/.test(pre) || REGULATOR_RE.test(t) || REG_NEAR.test(pre)))
      || (!inCue && (/(?:geregelte\w*|stabilisierte\w*)\s+$/.test(pre) || (REG_BEFORE.test(pre) && !SOURCE_AFTER.test(post))))
    // Motorspannung: das nächste Stichwort ist ein Motor und steht in der Nähe („6-V-Motor", „Motoren mit 9 V") – eine
    // Regler- oder Eingangsangabe ist es nie, außer der Motor hängt ausdrücklich daran („Motoren an 6 V")
    const motorAt = /motor(?:en|s)?\s+(?:an|mit|bei|für)\s+(?:je(?:weils)?\s+)?(?:(?:einem|einer|den|dem|der)\s+)?$/.test(pre)
    if (!outCue && dm >= 0 && (motorAt || (!inCue && (dp < 0 || dm < dp) && dm <= MOTOR_NEAR))) { r.motorVoltage = v; known.add('motorVoltage'); continue }
    if (outCue) {
      if (v === 5 || (v >= 3 && v <= 3.6)) { r.rails.push(v === 5 ? 5 : 3.3); known.add('rails'); railsNamed.add(v === 5 ? 5 : 3.3) }
      else outMissing.push(v)
      continue
    }
    if (v >= 3 && v <= 3.6 && lo === undefined && !BATTERY_RE.test(ctx)) { r.rails.push(3.3); railsNamed.add(3.3); continue }
    if (v === 5 && lo === undefined && /ausgang|schiene|rail|output|für|for|servo|ws2812|neopixel/.test(ctx) && !/usb/.test(ctx)) { r.rails.push(5); known.add('rails'); railsNamed.add(5); continue }
    if (v === 5 && lo === undefined) loose5.push({ at: b, usb: /usb/.test(ctx) || (dp >= 0 && dp <= 4) || inCue || nearest(tl, new RegExp(LOAD_KEY, 'g'), a, b) >= 0 && nearest(tl, new RegExp(LOAD_KEY, 'g'), a, b) <= 20 || BATTERY_RE.test(ctx) })
    vinCand.push({ v, ...(lo !== undefined ? { lo } : {}), dp: inCue ? (dp >= 0 ? Math.min(dp, 2) : 2) : dp, battery: BATTERY_RE.test(ctx), at: b })
  }
  if (outMissing.length) r.missing = [...(r.missing ?? []), outMissingText(outMissing)]
  // Korrektur im Satz („12 V, äh nee, doch 24 V"): die verworfene Angabe zählt nicht
  for (let i = vinCand.length - 2; i >= 0; i--) {
    const between = t.slice(vinCand[i].at, vinCand[i + 1].at - 6)
    if (/\b(?:äh|ähm|nee|nein|doch|quatsch|sorry|korrektur|ich meine|i mean|eigentlich|besser gesagt|stimmt nicht)\b/.test(between)) vinCand.splice(i, 1)
  }
  const cued = vinCand.filter(c => c.dp >= 0).sort((x, y) => x.dp - y.dp)
  const pick = cued[0] ?? vinCand[0]
  const vRange = pick?.lo !== undefined ? { lo: pick.lo, hi: pick.v } : undefined
  const vin: number | undefined = pick?.v, vinBattery = pick?.battery ?? false
  const usb = /usb/.test(t.replace(/usb[- ]?(seriell|serial|uart)/g, ''))
  const usbPower = /usb[- ]?c?[- ]?(betrieb|versorg|powered|power|speis|netzteil|stecker-?netzteil|steckernetzteil|lade|bus-?powered)|powerbank|(versorg\w*|betrieb\w*|powered|power(ed)?|speisung|strom)\s+(über|via|by|from|aus|per)\s+usb/.test(t)
  const battery = BATTERY_RE.test(t)
  // Akkupack aus mehreren Zellen in Reihe („2S LiPo", „3 Zellen"): Gleichspannung n × 3,7 V, voll n × 4,2 V
  const cm = /\b([2-9]|1[0-4])\s*s(?:\d+p)?\b|\b([2-6]|zwei|drei|vier)[ -]?(?:li-?ion-?|li-?po-?)?zellen/.exec(t)
  const cells = cm ? (Number(cm[1] ?? cm[2]) || ({ zwei: 2, drei: 3, vier: 4 } as Record<string, number>)[cm[2]] || 0) : 0
  if (cells >= 2 && battery) { r.power = range('dc', r1(cells * 3.7), true); known.add('power') }
  // ausdrücklich „über USB versorgt": andere Spannungen im Satz gehören dann zu Lasten mit eigener Versorgung
  else if (usbPower && !/netzteil|klemme|terminal|dc[- ]?buchse|hutschiene/.test(t.replace(/usb[- ]?(?:stecker-?)?netzteil\w*|steckernetzteil/g, ''))) { r.power = range('usb', 5); known.add('power') }
  else if (vin !== undefined) {
    // „9 V Akku" ist kein Li-Ion-Einzelzelle, sondern eine Quelle wie ein Netzteil (Klemme), nur mit größerem Bereich
    if (vRange) r.power = { source: 'dc', vMin: r1(vRange.lo), vMax: r1(vRange.hi) }   // „12-24 V": der genannte Bereich gilt, ohne Zuschlag
    else if (battery && vin <= 4.5) r.power = range('battery', vin)
    else if (usb && vin <= 5.5 && !/netzteil|supply|klemme|terminal|dc[- ]?buchse|hutschiene/.test(t)) r.power = range('usb', 5)
    else r.power = range('dc', vin, vinBattery || (battery && !/netzteil|supply/.test(t)))
    known.add('power')
  } else if (battery) { r.power = range('battery', 3.7); known.add('power') }
  else if (usbPower || usb) { r.power = range('usb', 5); known.add('power') }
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
  const size = /(\d+(?:[.,]\d+)?)\s*[x×]\s*(\d+(?:[.,]\d+)?)\s*mm/.exec(t)
  if (size) { r.board = { ...r.board, w: num(size[1]), h: num(size[2]) }; known.add('board') }
  const lay = /(2|4|zwei|vier|two|four)[- ]?(lagen|lagig|layers?|lagen-)/.exec(t)
  if (lay) { r.board = { ...r.board, layers: /4|vier|four/.test(lay[1]) ? 4 : 2 }; known.add('board') }
  const qty = /(\d+)\s*(stück|stk\.?|pcs|pieces|platinen|boards|exemplare)\b/.exec(t)
  if (qty) { r.qty = clamp(parseInt(qty[1], 10), 1, 10000); known.add('qty') }

  // Ergänzungen, die der Nutzer ausdrücklich nennt (sonst schlägt der Entwurf sie vor)
  const x = new Set<Extra>()
  if (present(t, 'überspannungs\\w*|überspannung|eingangsschutz|\\btvs\\b|suppressor|surge|transienten\\w*|sicherung|polyfuse|\\bptc\\b|\\bfuse\\b')) x.add('protect')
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
  if (present(t.replace(NOT_MEASURED_FREQ, ' '), 'frequenz\\w*|frequency|signaleingang|signal-?eingang|drehzahl\\w*|\\btacho\\w*|impulszähl\\w*|pulse?\\s+counter|pulszähl\\w*')) x.add('signal')
  // „Verstärker" ohne Audio-Zusammenhang (der steht unter MISSING): Vorverstärker für kleine Signale. Ein „LNA" oder
  // „HF-Verstärker" bei HF ist diese Stufe nicht (sie reicht nur bis einige MHz) – der Vorschlag nennt dann den HF-Verstärker
  const tAmp = hfContext(t) ? t.replace(LNA_WORDS, ' ') : t
  if (present(tAmp, 'vorverstärk\\w*|preamp\\w*|\\blna\\b|schwache\\s+signale|kleine\\s+signale|(?<![a-zäöüß])verstärker\\w*|amplifier') && !miss.some(m => m.startsWith('Audio'))) x.add('preamp')
  if (present(t, '\\bsma\\b|\\bbnc\\b|koax\\w*|coax\\w*')) x.add('sma')
  const IN_KEY = 'optokoppler\\w*|digital-?eingäng\\w*|digitaleingäng\\w*|schalteingäng\\w*|sps-?eingäng\\w*|(?:24|12)\\s*-?\\s*v\\s*-?\\s*eingäng\\w*|(?<!analog-?)eingäng(?:e|en)\\b|endschalter\\w*|näherungsschalter\\w*|initiatoren|digital\\s+inputs?|\\binputs\\b'
  // analoge Eingänge (0–10 V, 4–20 mA) sind keine Optokoppler-Eingänge – sie stehen unter „fehlt im Baukasten"
  const ti = t.replace(ANALOG_IN, ' '), tci = tc.replace(ANALOG_IN, ' ')
  if (present(ti, IN_KEY)) {
    x.add('inputs')
    const n = countBefore(tci, IN_KEY)
    if (n) { r.counts.input = Math.min(n, INPUT_MAX); known.add('counts.input') }
    if (n && n > INPUT_MAX) r.missing = [...(r.missing ?? []), countCapText(n, 'Eingänge', INPUT_MAX)]
  }
  if (x.size) { r.extras = [...x]; known.add('extras') }

  // Reine Versorgungsplatine („5-V-Spannungsregler von 12 V"): kein Mikrocontroller, solange nichts ihn braucht und der
  // Text keinen nennt – Sicherung, TVS und Betriebs-LED brauchen keinen. 3,3 V gibt es dann nur, wenn sie verlangt sind
  // (oder etwas an ihnen hängt, siehe normalize); nennt der Auftrag gar keine Ausgangsspannung, fragt openQuestions danach.
  const regulator = REGULATOR_RE.test(t)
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
const inDrv = (lo: number, hi: number) => lo >= LIMITS.drv8833[0] && hi <= LIMITS.drv8833[1]

/** Nur die Pflichtentscheidungen, höchstens vier – alles andere hat einen vernünftigen Vorgabewert. */
export function openQuestions(req: Requirements, known: string[]): Question[] {
  const k = new Set(known), q: Question[] = []
  if (!k.has('power')) q.push({ field: 'power', question: 'Wie wird die Platine versorgt?', options: [...POWER_OPTIONS] })
  if (req.acInput !== undefined && !k.has('acSupply')) q.push(acQuestion(req))
  // Mikrocontroller: Nennt der Text keinen, wird gefragt – er kommt nicht mehr still dazu. Zur Wahl steht, wofür es einen
  // Baustein gibt (Katalog); die Antwort darf auch ein anderer Controller sein – den meldet der Ablauf dann ehrlich.
  const avail = availableControllers()
  if (!k.has('mcu'))
    q.push({
      field: 'mcu',
      question: avail.length === 1 ? `Soll ein Mikrocontroller (${avail[0].short}${avail[0].radio ? ' mit ' + avail[0].radio.replace(' LE', '') : ''}) die Funktionen steuern?` : 'Welcher Mikrocontroller soll die Funktionen steuern?',
      options: [...avail.map(c => `Ja, ${c.short}`), 'Nein, ohne Mikrocontroller']
    })
  // Der Auftrag nennt einen Controller, für den es (noch) keinen Baustein gibt: einmal mit den echten Alternativen fragen.
  // Bleibt der Nutzer dabei, hält die Prüfung den Plan an (checkRequirements) – gebaut wird nie still etwas anderes.
  else if (req.mcu !== NO_MCU && !isAvailable(req.mcu) && !k.has('mcuAlt'))
    q.push({
      field: 'mcuAlt',
      question: `Für den gewünschten Mikrocontroller ${controllerShort(req.mcu)} gibt es im Baukasten noch keinen Baustein. Womit soll ich stattdessen bauen?`,
      options: [...avail.map(c => `${c.short} stattdessen`), 'Ohne Mikrocontroller', `Bei ${controllerShort(req.mcu)} bleiben (nicht baubar)`]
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
    q.push({ field: 'switchSide', question: `Auf welcher Seite sollen die Lasten geschaltet werden? Minus schalten (Low-Side, N-Kanal-MOSFET): die Lasten hängen gemeinsam an Plus – wenige Bauteile, bis ${de1(LIMITS.lowsideA)} A je Ausgang. Plus schalten (High-Side, P-Kanal-MOSFET im TO-252): die Lasten hängen an gemeinsamer Masse – mehr Bauteile, dafür auch für größere Ströme.`, options: ['Minus schalten (Low-Side)', 'Plus schalten (High-Side)'] })
  return q.slice(0, 4)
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
    return { field: 'mcuAlt', question: `Für den gewünschten Mikrocontroller ${controllerShort(req.mcu)} gibt es im Baukasten noch keinen Baustein. Womit soll ich stattdessen bauen?`, options: [...availableControllers().map(c => `${c.short} stattdessen`), 'Ohne Mikrocontroller'] }
  if (text.startsWith('Plus schalten') && req.switchSide === 'high' && !LOAD_SWITCH.high)
    return { field: 'switchSideAlt', question: 'Plus schalten (High-Side, P-Kanal-MOSFET) kann der Baukasten noch nicht – vorhanden ist nur der Low-Side-Schalter (N-Kanal-MOSFET schaltet Minus, die Lasten hängen gemeinsam an Plus). Soll ich stattdessen Minus schalten?', options: ['Ja, Minus schalten (Low-Side)'] }
  const limit = loadLimit(req)
  if (text.startsWith('Laststrom ') && limit > 0 && (req.loadCurrent ?? 0) > limit)
    return { field: 'loadCurrent', question: `${de(req.loadCurrent!)} A je Ausgang schafft der ${req.switchSide === 'high' ? 'High-Side-Schalter' : 'Low-Side-Schalter'} im Baukasten nicht (höchstens ${de(limit)} A). Mit welchem Strom je Ausgang soll ich bauen?`, options: currentOptions(limit).reverse() }
  if (text.startsWith('Wechselspannung') && req.acInput !== undefined) return acQuestion(req)
  return undefined
}

/** Erste Zahl im Text (Komma oder Punkt), sonst undefined. */
const firstNum = (s: string) => { const m = /(\d+(?:[.,]\d+)?)/.exec(s); return m ? num(m[1]) : undefined }

/** Übernimmt eine Antwort – eine der angebotenen Optionen oder freien Text. */
export function applyAnswer(req: Requirements, field: string, answer: string): Requirements {
  return applyAnswerEx(req, field, answer).req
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
    case 'power': {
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
      const none = /^(?:nein|no|none)\b|without|ohne\s+(?:mikro-?)?controller|ohne\s+(?:mcu|prozessor|µc)|kein(?:en)?\s+(?:mikro-?)?(?:controller|prozessor|mcu|µc)|^(?:ohne|keine[nr]?)[\s,.!]*$/.test(t)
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
    case 'rail5':
      if (replyYes(t)) r.rails = [...r.rails, 5]
      else if (!/^(?:nein|no\b|nicht|kein|ohne)/.test(t)) fail(`„${a.slice(0, 60)}" verstehe ich weder als Ja noch als Nein.`)
      break
    case 'motorVoltage': if (v !== undefined && v > 0) r.motorVoltage = clamp(v, 1, 48); else fail(`In „${a.slice(0, 60)}" steht keine Spannung.`); break
    case 'loadCurrent':
      if (v !== undefined && v > 0) {
        r.loadCurrent = r2(clamp(/ma\b/.test(t) ? v / 1000 : v, 0.01, 20))
        // war mehr gewünscht, als ein Baustein schafft, und wird nun gesenkt: der Wunsch bleibt als nicht umgesetzt vermerkt
        const lim = loadLimit(req)
        if ((req.loadCurrent ?? 0) > lim && r.loadCurrent < req.loadCurrent!) r.loadCurrentWish = req.loadCurrentWish ?? req.loadCurrent
        if (r.loadCurrent > lim) note = `${String(r.loadCurrent).replace('.', ',')} A je Ausgang schafft der Lastschalter im Baukasten nicht (höchstens ${de1(lim)} A) – der Plan hält dafür an.`
      } else fail(`In „${a.slice(0, 60)}" steht kein Strom.`)
      break
    case 'qty': if (v !== undefined) r.qty = clamp(Math.round(v), 1, 10000); else fail(`In „${a.slice(0, 60)}" steht keine Stückzahl.`); break
    case 'counts.led': case 'counts.load': case 'counts.motor': {
      const n = /^\d/.test(t) ? v : toNum(t.split(/\s+/)[0])
      if (n !== undefined && Number.isFinite(n)) r.counts[field.slice(7) as 'led'] = clamp(Math.round(n), 0, 16)
      else fail(`In „${a.slice(0, 60)}" steht keine Anzahl.`)
      break
    }
    case 'rails': r.rails = [...t.matchAll(/(\d+(?:[.,]\d+)?)/g)].map(m => num(m[1])).filter(x => x > 0 && x <= 24); break
    case 'name': if (a) r.name = a.slice(0, 40); break
    default: return free()
  }
  return { req: normalize(understood ? r : { ...req }), understood, ...(note ? { note } : {}) }
}

/** Satz für eine gekappte Anzahl („6 Taster") – steht unter „fehlt im Baukasten", damit der Plan anhält statt still zu kürzen. */
const countCapText = (n: number, what: string, max: number) => `${n} ${what}: Der Baukasten setzt höchstens ${max} ${what} – gebaut würden ${max} statt ${n}. Die Anzahl ändern oder ausdrücklich mit ${max} weiterbauen.`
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
    else if (k === 'motorCurrent') out.motorCurrent = p.req.motorCurrent
    else if (k === 'loadCurrent') out.loadCurrent = p.req.loadCurrent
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
  if (vMax > LIMITS.buck3v3[1]) block(`Eingang bis ${de(vMax)} V: Die Schaltregler im Baukasten (AP63203/AP63205) vertragen höchstens 32 V – ein Vorregler oder ein anderer Regler ist nötig.`)
  if (source === 'usb' && (vMin < 4.3 || vMax > 5.5)) block(`USB liefert 5 V (4,5–5,5 V), nicht ${de(vMin)}–${de(vMax)} V.`)
  if (source === 'battery' && (vMin < 2.5 || vMax > 4.35)) block(`Eine Li-Ion-Zelle liegt bei 3,0–4,2 V; ${de(vMin)}–${de(vMax)} V passen nicht dazu (mehrere Zellen in Reihe: als Gleichspannungseingang angeben).`)
  if (vMax > LIMITS.ldoDirectMax && vMin < LIMITS.buck3v3[0]) block(`Eingang ${de(vMin)}–${de(vMax)} V: Unter 3,8 V regelt der AP63203 nicht mehr sauber auf 3,3 V, über 5,5 V wird der Längsregler zu heiß – den Bereich enger fassen.`)
  if (req.rails.includes(5)) {
    if (source === 'battery') block('5 V aus einer Li-Ion-Zelle braucht einen Aufwärtswandler – im Baukasten gibt es keinen.')
    else if (vMax > LIMITS.ldoDirectMax && vMin < LIMITS.buck5v[0]) block(`Für 5 V braucht der AP63205 mindestens 5,5 V am Eingang; der Eingang fällt bis ${de(vMin)} V.`)
  }
  if (source === 'dc' && vMax > LIMITS.revpolVds) block(`Der Verpolschutz-MOSFET AO3401A sperrt höchstens 30 V; ${de(vMax)} V sind zu viel.`)
  if (f.has('motor')) {
    const mv = req.motorVoltage
    if (mv !== undefined && (mv < LIMITS.drv8833[0] || mv > LIMITS.drv8833[1])) block(`Motorspannung ${de(mv)} V liegt außerhalb des DRV8833 (2,7–10,8 V) – der Motortreiber wird so nicht eingesetzt; ${mv > LIMITS.drv8833[1] ? 'für höhere Spannungen einen anderen Treiber (z. B. DRV8871 bis 45 V) wählen' : 'die Motorspannung auf mindestens 2,7 V anheben'} oder die Motorspannung ändern.`)
    if (mv === undefined && source === 'dc' && !inDrv(vMin, vMax)) block(`Die Motoren sollen aus dem Eingang laufen, aber ${de(vMin)}–${de(vMax)} V passen nicht zum DRV8833 (2,7–10,8 V) – Motorspannung angeben.`)
    // Strom je Motor gegen den einzigen Treiber im Baukasten: nie still mit 1,5 A bauen, wenn mehr verlangt ist
    const mc = req.motorCurrent ?? 0
    if (mc > LIMITS.drv8833A) block(`Motorstrom ${de(mc)} A je Motor: Der Motortreiber im Baukasten (DRV8833) liefert dauerhaft höchstens ${de(LIMITS.drv8833A)} A je H-Brücke (Spitze 2 A) – einen stärkeren Treiber gibt es im Baukasten nicht. Entscheide: Motoren bis ${de(LIMITS.drv8833A)} A einsetzen oder die Motoren weglassen und über einen externen Treiber betreiben.`)
    if (req.counts.motor > 4) block(`${req.counts.motor} Motoren: mehr als zwei Treiber (4 Kanäle) sind im Entwurf nicht vorgesehen.`)
  }
  if (req.acInput !== undefined) {
    const v = req.acInput
    block(`Wechselspannung am Eingang${v ? ` (${de(v)} V AC)` : ''}: Gleichrichter und Siebung fehlen im Baukasten – der Entwurf baut nur Gleichspannungseingänge.${v ? ` Gleichgerichtet und gesiebt wären es im Leerlauf rund ${de(v * Math.SQRT2 - 1.4)} V (Scheitelwert ${de(v * Math.SQRT2)} V minus zwei Diodenstrecken), unter Last weniger und mit Brumm.` : ''} Entscheide: externes Netzteil mit Gleichspannung, oder bestätigen, dass doch Gleichspannung anliegt.`)
  }
  const lc = req.loadCurrent ?? 0, highOk = req.switchSide === 'high' && LOAD_SWITCH.high
  if (f.has('load') && highOk) {
    // High-Side: P-MOSFET im TO-252 – Grenze aus Eingangsspannung und Erwärmung gerechnet (loads.ts)
    const lim = loadLimit(req), d = highSideDesign(vMin, vMax, Math.max(lc, 0.5), !!req.pwm)
    if (lim > 0 && lc > lim) block(`Laststrom ${de(lc)} A je Ausgang: Der High-Side-Schalter (${PFET.type} im TO-252) schafft bei ${de(vMin)}–${de(vMax)} V${req.pwm ? ' mit PWM' : ''} höchstens ${de(lim)} A je Ausgang – darüber wird er zu heiß (${de(d.pTot)} W wären rund ${de(d.dT)} K Erwärmung). Mit höchstens ${de(lim)} A je Ausgang lässt sich bauen; sonst die Last auf zwei Ausgänge verteilen oder über ein externes Relais oder Schütz schalten.`)
    else for (const p of d.problems) block('Plus schalten (High-Side): ' + p)
  } else if (f.has('load') && lc > LIMITS.lowsideA) {
    const hi = LOAD_SWITCH.high && req.switchSide !== 'high' ? highSideMaxAmps(vMin, vMax, !!req.pwm) : 0
    block(`Laststrom ${de(lc)} A je Ausgang: Der Low-Side-Schalter im Baukasten (AO3400A im SOT-23) schafft dauerhaft etwa ${de(LIMITS.lowsideA)} A.` + (hi > LIMITS.lowsideA
      ? ` Für mehr Strom gibt es den High-Side-Schalter (P-MOSFET im TO-252, schaltet Plus, die Lasten hängen an gemeinsamer Masse): bei diesem Eingang bis ${de(hi)} A je Ausgang. Entscheide: Plus schalten oder höchstens ${de(LIMITS.lowsideA)} A je Ausgang.`
      : ` Mit höchstens ${de(LIMITS.lowsideA)} A je Ausgang lässt sich bauen; sonst die Last über ein externes Relais oder Schütz schalten.`))
  }
  if (f.has('load') && req.switchSide === 'high' && !LOAD_SWITCH.high) block('Plus schalten (High-Side, P-Kanal-MOSFET): Diesen Lastschalter gibt es im Baukasten noch nicht. Vorhanden ist nur der Low-Side-Schalter – ein N-Kanal-MOSFET schaltet Minus, die Lasten hängen gemeinsam an Plus. Für Lasten an gemeinsamer Masse passt das nicht; entscheide, ob auf Minus schalten (Low-Side) umgestellt wird.')
  if (f.has('load') && req.pwm && !highOk) {
    // Low-Side: Der GPIO lädt das Gate über 100 Ω um (angesetzt 10 mA, Gate-Ladung des AO3400A 7 nC) – beide Flanken zusammen
    const tSw = 2 * 7e-9 / 0.01, a = Math.min(lc || 0.5, LIMITS.lowsideA), pSw = 0.5 * vMax * a * tSw * F_PWM
    note(`PWM-Dimmen: Der Low-Side-Schalter wird direkt vom GPIO über 100 Ω angesteuert, ohne Gate-Treiber. Die Gate-Ladung des AO3400A (7 nC) ist klein: Beide Flanken zusammen dauern rund ${de(tSw * 1e6)} µs, bei ${F_PWM / 1000} kHz und ${de(a)} A sind das höchstens ${de(pSw * 1000)} mW Schaltverlust je Ausgang. Über etwa 5 kHz am Muster die Erwärmung prüfen.`)
  }
  if (f.has('lipo') && source === 'dc' && vMax > LIMITS.mcp73831Max) block(`Der Laderegler MCP73831 verträgt höchstens 6 V am Eingang; bei ${de(vMax)} V Versorgung braucht er 5 V aus einem eigenen Regler oder von USB.`)
  // Pinregeln und Fähigkeiten des gewählten Controllers (Katalog) – nur für Controller mit Baustein
  const ctl = controllerById(req.mcu), spec = controllerSpec(req.mcu), mc = ctl?.short ?? req.mcu
  const withCap = (ok: (id: string) => boolean) => availableControllers().filter(c => ok(c.id)).map(c => c.short).join(', ') || 'keiner'
  if (f.has('usb-serial') && req.mcu === DEFAULT_MCU) note('Der ESP32-S3 hat USB eingebaut (Programmieren und serielle Ausgabe) – ein USB-Seriell-Wandler ist dafür nicht nötig.')
  else if (f.has('usb-serial') && spec && (spec.prog === 'usb' || spec.prog === 'module')) note(`${mc}: USB ist ${spec.prog === 'usb' ? 'im Chip eingebaut' : 'auf dem Modul vorhanden'} (Programmieren und serielle Ausgabe) – ein USB-Seriell-Wandler ist dafür nicht nötig.`)
  else if (f.has('usb-serial') && spec) note(`USB-Seriell nicht eingesetzt: Der ${mc} hat kein USB, und der USB-Seriell-Baustein (CH340C an 5 V) arbeitet mit 5-V-Pegeln, die der ${mc} nicht verträgt. Programmiert wird über ${spec.prog === 'uart' ? 'eine Stiftleiste mit einem externen USB-Seriell-Adapter (3,3-V-Pegel)' : 'den ISP-Stecker'}.`)
  if (f.has('wifi') && req.mcu === 'none') block('WLAN/Bluetooth braucht einen Mikrocontroller.')
  if (f.has('wifi') && spec && !ctl?.radio) block(`WLAN/Bluetooth: Der ${mc} hat keinen Funk. Controller mit Funk im Baukasten: ${withCap(id => !!controllerById(id)?.radio)}.`)
  else if (f.has('wifi') && spec && /bluetooth|\bble\b/i.test(req.summary) && !/bluetooth/i.test(ctl?.radio ?? '')) block(`Bluetooth: Der ${mc} hat nur ${ctl?.radio}. Controller mit Bluetooth im Baukasten: ${withCap(id => /bluetooth/i.test(controllerById(id)?.radio ?? ''))}.`)
  if (f.has('can') && spec && !spec.can) block(`CAN-Bus: Der ${mc} hat keinen CAN-Controller – der Baustein im Baukasten ist nur der Transceiver (SN65HVD230). Controller mit CAN im Baukasten: ${withCap(id => !!controllerSpec(id)?.can)}.`)
  if (f.has('rs485') && spec && !spec.free.some(p => p.caps.includes('tx'))) block(`RS-485: Der ${mc} hat keinen freien UART (der eine dient zum Programmieren). Controller mit freiem UART im Baukasten: ${withCap(id => !!controllerSpec(id)?.free.some(p => p.caps.includes('tx')))}.`)
  if (req.mcu === 'none' && req.features.some(x => NEEDS_MCU.includes(x))) note('Ohne Mikrocontroller bleiben die Steuereingänge (LEDs, Lasten, Busse) offen und führen nur auf Anschlüsse.')
  // wie plan.ts: je Motor IN1/IN2, dazu einmal MOT_SLEEP und MOT_FAULT für alle Treiber
  const nMot = f.has('motor') ? Math.min(req.counts.motor, 4) : 0
  const x = new Set(req.extras ?? [])
  const gpio = req.counts.led + req.counts.load + (nMot > 0 ? 2 * nMot + 2 : 0) + (f.has('can') ? 2 : 0) + (f.has('rs485') ? 3 : 0) + (f.has('i2c') ? 2 : 0)
    + (x.has('inputs') ? req.counts.input ?? 0 : 0) + (x.has('button') ? req.counts.button ?? 0 : 0) + (x.has('vsense') ? 1 : 0) + (x.has('signal') ? 1 : 0)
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
    board: {
      type: 'object',
      properties: { w: { type: 'number' }, h: { type: 'number' }, layers: { type: 'integer', enum: [2, 4] } }
    },
    qty: { type: 'integer', minimum: 1 },
    missing: { type: 'array', items: { type: 'string' }, description: 'Gewünschtes, das der Baukasten nicht bauen kann – je ein kurzer Eintrag „Stichwort: Grund" (z. B. „SD-Karte: kein Kartenhalter im Baukasten"); sonst []' }
  },
  required: ['name', 'summary', 'power', 'rails', 'mcu', 'features', 'counts', 'board', 'qty', 'missing']
}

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
  vMin = clamp(vMin ?? vMax ?? fb.power.vMin, 0.5, 60); vMax = clamp(vMax ?? vMin, 0.5, 60)
  if (vMin > vMax) [vMin, vMax] = [vMax, vMin]

  const rails = Array.isArray(o.rails) ? [...new Set(o.rails.map(asNum).filter((v): v is number => v !== undefined && v >= 0.8 && v <= 24).map(r2))] : fb.rails
  const feats = Array.isArray(o.features) ? o.features.map(x => String(x).toLowerCase().trim().replace(/_/g, '-')).map(x => x === 'i²c' ? 'i2c' : x === 'rs-485' ? 'rs485' : x === 'ble' || x === 'bluetooth' ? 'wifi' : x === 'relay' || x === 'relais' ? 'load' : x).filter((x): x is Feature => FEATURES.includes(x as Feature)) : fb.features
  const c = obj(o.counts)
  const cnt = (v: unknown, d: number, max: number) => { const n = asNum(v); return n === undefined ? d : clamp(Math.round(n), 0, max) }
  const b = obj(o.board)
  const bw = asNum(b.w), bh = asNum(b.h), bl = asNum(b.layers)
  const board: Requirements['board'] = {
    ...(bw !== undefined && bw > 0 ? { w: clamp(bw, 10, 500) } : fb.board.w !== undefined ? { w: fb.board.w } : {}),
    ...(bh !== undefined && bh > 0 ? { h: clamp(bh, 10, 500) } : fb.board.h !== undefined ? { h: fb.board.h } : {}),
    ...(bl === 2 || bl === 4 ? { layers: bl as 2 | 4 } : fb.board.layers ? { layers: fb.board.layers } : {})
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
    counts: { led: cnt(c.led, fb.counts.led, 16), load: cnt(c.load, fb.counts.load, 8), motor: cnt(c.motor, fb.counts.motor, 4) },
    board,
    qty: qty !== undefined ? clamp(Math.round(qty), 1, 10000) : fb.qty
  }
  if (lc !== undefined && lc > 0) out.loadCurrent = r2(clamp(lc, 0.01, 20)); else if (fb.loadCurrent !== undefined) out.loadCurrent = fb.loadCurrent
  if (mv !== undefined && mv > 0) out.motorVoltage = r2(clamp(mv, 1, 48)); else if (fb.motorVoltage !== undefined) out.motorVoltage = fb.motorVoltage
  const mcur = asNum(o.motorCurrent) ?? fb.motorCurrent
  if (mcur !== undefined && mcur > 0) out.motorCurrent = r2(clamp(mcur, 0.01, 50))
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
  if (missing.length) out.missing = missing
  // Ergänzungen und Vormerkungen: aus dem JSON, soweit gültig, sonst aus fallback (das Modell liefert sie nicht)
  const ex = Array.isArray(o.extras) ? o.extras.map(v => String(v).toLowerCase().trim()).filter((v): v is Extra => EXTRAS.includes(v as Extra)) : fb.extras ?? []
  if (ex.length) out.extras = [...new Set(ex)]
  const ci = asNum(c.input), cb = asNum(c.button)
  if (ci !== undefined) out.counts.input = clamp(Math.round(ci), 0, INPUT_MAX); else if (fb.counts.input !== undefined) out.counts.input = fb.counts.input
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
  const done: string[] = [], open: string[] = []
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
  if (req.mcuWish && req.mcuWish !== req.mcu) open.push(`Mikrocontroller ${controllerShort(req.mcuWish)} (fehlt im Baukasten, ${mcu ? `ersetzt durch ${ctl?.short ?? req.mcu}` : 'ohne Mikrocontroller gebaut'})`)
  // 5 V: aus dem Regler oder (bis 5,5 V Eingang) direkt vom Eingang. Ohne Mikrocontroller ist die Schiene der Zweck der
  // Platine – ein Regler ohne Anschluss nach außen zählt dann nicht
  if (req.rails.includes(5)) {
    const direct = src !== 'battery' && req.power.vMax <= LIMITS.ldoDirectMax
    if (!has('buck5v')) item(direct, '5-V-Versorgung')
    else item(mcu || has('j_out'), '5-V-Versorgung', 'Regler im Plan, aber kein Anschluss mit +5 V nach außen')
  }
  if (!mcu && req.rails.includes(3.3)) item(has('ldo3v3', 'buck3v3', 'ldo3v3_lp'), '3,3-V-Versorgung')
  if (f.has('wifi')) item(mcu && !!ctl?.radio && has(mcuBlock), 'WLAN/Bluetooth', 'braucht einen Mikrocontroller mit Funk')
  if (f.has('usb-serial')) item(mcu && ctl?.usb ? has(mcuBlock) : has('usbuart'), 'USB-Seriell')
  if (f.has('can')) item(has('can'), 'CAN-Bus')
  if (f.has('rs485')) item(has('rs485'), 'RS-485')
  if (f.has('i2c')) item(has('i2c'), 'I²C-Anschluss')
  if (f.has('lipo')) item(has('lipo'), 'Li-Ion-Laderegler')
  if (f.has('crystal')) item(isAvailable(req.mcu) ? has(mcuBlock) : has('crystal'), 'Quarz')
  if (f.has('led')) { const k = n('led'); item(k >= req.counts.led, `${req.counts.led} Status-LED${req.counts.led === 1 ? '' : 's'}`, `${k} im Plan`) }
  if (f.has('load')) {
    const k = n('lowside') + n('highside')
    item(k >= req.counts.load, `${req.counts.load} Lastausg${req.counts.load === 1 ? 'ang' : 'änge'}`, `${k} im Plan`)
    // gewünschte Schaltseite: Plus schalten zählt nur mit einem High-Side-Baustein; ein mit Zustimmung ersetzter Wunsch bleibt offen
    if (req.switchSide === 'high') item(n('highside') >= req.counts.load, 'Lasten am Plus geschaltet (High-Side)', LOAD_SWITCH.high ? 'nicht im Plan' : 'fehlt im Baukasten')
    if (req.switchWish === 'high' && req.switchSide !== 'high') open.push('Lasten am Plus geschaltet (High-Side) (fehlt im Baukasten, stattdessen wird Minus geschaltet)')
    if (req.loadCurrentWish !== undefined && req.loadCurrentWish > (req.loadCurrent ?? 0)) open.push(`${String(req.loadCurrentWish).replace('.', ',')} A je Lastausgang (fehlt im Baukasten, gebaut für höchstens ${String(req.loadCurrent ?? 0.5).replace('.', ',')} A)`)
  }
  if (f.has('motor')) { const k = 2 * n('motor') + n('motor_1'); item(k >= req.counts.motor, `${req.counts.motor} DC-Motor${req.counts.motor === 1 ? '' : 'en'}`, k ? `${k} im Plan` : 'Motortreiber nicht eingesetzt') }
  if (x.has('protect')) item(has('protect'), 'Eingangsschutz')
  if (x.has('vsense')) item(has('vsense'), 'Spannungsmessung')
  if (x.has('pwrled')) item(has('pwrled'), 'Betriebs-LED')
  if (x.has('button')) { const k = n('button'), w = req.counts.button ?? 1; item(k >= w, `${w} Taster`, `${k} im Plan`) }
  if (x.has('signal')) item(has('signal'), 'Signaleingang')
  if (x.has('preamp')) item(has('preamp'), 'Vorverstärker')
  if (x.has('sma')) item(has('sma'), 'SMA-Buchse')
  if (x.has('inputs')) { const k = n('input'), w = req.counts.input ?? 4; item(k >= w, `${w} Optokoppler-Eingänge`, `${k} im Plan`) }
  if (x.has('busprotect')) item(has('busprotect'), 'Busschutz')
  // Sensoren selbst baut der Entwurf nicht – es zählt, ob ein passender Anschluss im Plan steckt: Messfühler brauchen den
  // I²C-Stecker; schaltende Sensoren und ein „Sensoreingang" sind auch mit Optokoppler- oder Signaleingang umgesetzt
  const sw = sensorWishes(req.summary), ext = '(der Sensor selbst sitzt nicht auf der Platine)'
  const viaI2c = f.has('i2c') && has('i2c'), viaIn = x.has('inputs') && has('input'), viaSig = x.has('signal') && has('signal')
  const sens = new Set<string>(), gaps = new Set<string>()
  if (sw.bus) { if (viaI2c) sens.add(`Sensor über den I²C-Stecker ${ext}`); else gaps.add('Sensor (kein passender Anschluss eingeplant – Messfühler gehen nur über den I²C-Stecker)') }
  if (sw.input) {
    if (viaIn || viaSig) sens.add(`Sensor ${viaIn ? 'an den Optokoppler-Eingängen' : 'am Signaleingang'} ${ext}`)
    else if (viaI2c) sens.add(`Sensor über den I²C-Stecker ${ext}`)
    else gaps.add('Sensor (kein Eingang eingeplant – möglich sind Optokoppler-Eingänge, der Signaleingang oder der I²C-Stecker)')
  }
  done.push(...sens); open.push(...gaps)
  if (req.acInput !== undefined) open.push('Versorgung mit Wechselspannung (Gleichrichter fehlt im Baukasten)')
  for (const m of req.missing ?? []) open.push(`${missingLabel(m)} (fehlt im Baukasten)`)
  for (const m of dropped) if (!req.missing?.includes(m)) open.push(`${missingLabel(m)} (fehlt im Baukasten, weggelassen)`)
  const total = done.length + open.length
  return { done, open, covered: done.length, total, complete: open.length === 0, text: `Auftrag abgedeckt: ${done.length} von ${total}` + (open.length ? ` – nicht umgesetzt: ${open.join('; ')}` : '') }
}
/** Stichworte der offenen Punkte ohne Klammerzusatz – für kurze Meldungen („fehlt: SD-Karte, Sensor"). */
export const coverageGaps = (c: Pick<Coverage, 'open'>): string => c.open.map(o => o.replace(/\s*\(.*$/, '')).join(', ')
