// Anforderungen an einen Entwurf: was die Platine können soll, in einer festen Form, mit der die Architektur (plan.ts)
// deterministisch arbeiten kann. Quelle ist entweder die strukturierte Ausgabe eines Sprachmodells (REQUIREMENTS_SCHEMA,
// danach coerceRequirements) oder der Stichwort-Parser hier als Rückfall – kleine lokale Modelle liefern nicht immer
// sauberes JSON. Was nicht sicher erkannt ist, fragt der Ablauf über openQuestions nach, statt still zu raten.

export type PowerSource = 'usb' | 'dc' | 'battery'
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
  mcu: 'esp32s3' | 'none'
  features: Feature[]
  /** wie viele; input = Optokoppler-Eingänge, button = Taster (nur mit den Ergänzungen „inputs" bzw. „button") */
  counts: { led: number; load: number; motor: number; input?: number; button?: number }
  loadCurrent?: number               // A je Lastausgang
  motorVoltage?: number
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
  // Schaltregler AP63203/AP63205 je 2 A, AMS1117 1 A, AP2112K 0,6 A
  revpolA: 3, usbA: 3, buckA: 2, ams1117A: 1, ap2112A: 0.6
} as const
/** Ladeschluss- zu Nennspannung einer Li-Ion-Zelle (4,2 V / 3,7 V) – gilt auch für Packs aus mehreren Zellen. */
export const LIION_FULL = 4.2 / 3.7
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
    rails: [3.3], mcu: 'esp32s3', features: [],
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
  if (mcu === 'esp32s3' || ['can', 'rs485', 'i2c'].some(k => f.has(k as Feature)) || ['vsense', 'pwrled', 'button', 'signal', 'inputs'].some(k => x.has(k as Extra))) rails.add(3.3)
  const out: Requirements = { ...r, mcu, counts, features: FEATURES.filter(k => f.has(k)), rails: [...rails].sort((a, b) => b - a) }
  if (x.size) out.extras = EXTRAS.filter(k => x.has(k)); else delete out.extras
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
/** Kommt das Stichwort mindestens einmal unverneint vor? */
function present(t: string, src: string): boolean {
  for (const m of t.matchAll(new RegExp(src, 'g'))) {
    const a = m.index!, b = a + m[0].length
    if (!NEG_BEFORE.test(t.slice(Math.max(0, a - 40), a)) && !NEG_AFTER.test(t.slice(b, b + 50))) return true
  }
  return false
}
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
  [ANALOG_KEY, 'Analoge Ein-/Ausgänge (0–10 V, 4–20 mA, Analogsignale): Spannungsteiler, Schutz und Bürde dafür fehlen im Baukasten noch – die ADC-Pins des ESP32 vertragen nur 0–3,3 V.']
]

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
  const missing = MISSING.filter(([re]) => present(t, re)).map(([, text]) => text)
  // Ein I²C-OLED passt an den I²C-Stecker
  const miss = missing.filter(m => !(m.startsWith('Display') && /i2c|i²c/.test(t)))
  if (miss.length) r.missing = miss

  // Name: der Anfang bis zum ersten „mit/with/für" oder Satzzeichen – kurz genug für einen Dateinamen
  const words = raw.split(/[,.;:!?]|\s(?:mit|with|für|for|und|and)\s/i)[0].trim().split(/\s+/)
  const cut = words.findIndex((w, i) => i > 0 && /^\d/.test(w))   // „Motorsteuerung 2 DC-Motoren" → „Motorsteuerung"
  const head = words.slice(0, Math.min(4, cut > 0 ? cut : 4)).join(' ')
  if (head) { r.name = head.slice(0, 40); known.add('name') }

  // Mikrocontroller
  if (/ohne\s+(mikro)?controller|ohne\s+(mcu|prozessor|µc)|kein(en)?\s+(mikro)?(controller|prozessor|mcu|µc)|rein(e)?\s+hardware|nur\s+hardware|without\s+(an?\s+)?(mcu|micro-?controller|processor)|no\s+(mcu|micro-?controller|processor)/.test(t)) { r.mcu = 'none'; known.add('mcu') }
  else if (/esp-?32|\besp\b|mikrocontroller|micro-?controller|\bmcu\b|controller|steuerung|wlan|wi-?fi|bluetooth|\bble\b|\biot\b|firmware|arduino|handy|smartphone|\bapp\b|heimnetz/.test(t)) { r.mcu = 'esp32s3'; known.add('mcu') }

  // Funktionen
  // „Funk", „Funkmodul" – aber nicht „Funktion", „funktioniert", „Funktionen"
  if (present(t, 'wlan|wi-?fi|bluetooth|\\bble\\b|\\bfunk(?!tion)|wireless|\\biot\\b|handy|smartphone|\\bapp\\b|heimnetz')) f.add('wifi')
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
  if (present(t, LOAD_KEY)) {
    f.add('load')
    const how = { word: false }
    const n = countBefore(tc, LOAD_KEY, how) ?? countBefore(tc, '(?:last)?ausg[aä]ng\\w*|kan[aä]le?\\b|channels?\\b|outputs?\\b', how)
    // ohne Zahl: verschiedene Lasten zählen („Bilgepumpe und Ankerlicht" = 2); „ein"/„einen" ist schwach – das Modell darf es besser wissen.
    // Die Spule eines Relais oder Schützes („Relais mit 5 V Spule", „Relaisspule", „Schützspule", „Relais mit Magnetspule",
    // „Relais (Magnetspule 12 V)", „Relais, deren Magnetspule 24 V hat", „Relais mit eigener Magnetspule") ist keine eigene Last –
    // eine Magnetspule neben dem Relais („Relais und Magnetspule") schon.
    const coilOf = /relais|relay|schütz|schuetz/.test(t)
    const ownCoil = (m: RegExpMatchArray) => /spulen?$/.test(m[0]) && (/^(?:(?:relais|relay|sch(?:ü|ue)tz)[a-zäöüß-]*)?spulen?$/.test(m[0])
      || /(?:relais|relay|sch(?:ü|ue)tz)[a-zäöüß]*(?:\s+(?:mit|with)\s+|\s*\(\s*|\s*,?\s+(?:deren|dessen|whose)\s+)(?:(?:einer|eine|einem|der|die|ihrer|ihre|seiner|seine|eigener|eigenen|eigene|a|its|their|own)\s+){0,2}(?:\d+(?:[.,]\d+)?\s*-?\s*v(?:olt)?[\s-]*)?$/.test(t.slice(Math.max(0, m.index! - 40), m.index)))
    const kinds = new Set([...t.matchAll(new RegExp(LOAD_KEY, 'g'))].filter(m => !(coilOf && ownCoil(m))).map(m => m[0])).size
    r.counts.load = n && !(n === 1 && kinds > 1) ? n : Math.max(1, Math.min(kinds, COUNT_MAX))
    if (n && !(n === 1 && how.word)) known.add('counts.load')
    // Relaisspulen ziehen typisch 30–150 mA: dann ist die Stromfrage überflüssig
    if (/relais|relay/.test(t) && !/ventil|valve|pump|l[üu]fter|fan|heiz|heater|streifen|strip|solenoid/.test(t)) { r.loadCurrent = 0.2; known.add('loadCurrent') }
  }
  // Status-LEDs: ohne LED-Streifen und ohne Betriebs-LED (die ist die Ergänzung pwrled, keine Status-LED am GPIO)
  const noLed = (s: string) => s.replace(/led[- ]?(streifen|strips?|leisten?|b[äa]nder|band|strahler)/g, '').replace(PWRLED_RE, ' ')
  const leds = noLed(t), ledsC = noLed(tc)
  if (present(leds, '\\bleds?\\b|\\bled-|leuchtdiode|status-?anzeige')) {
    f.add('led')
    const n = countBefore(ledsC, '\\bleds?\\b|\\bled-|leuchtdiode')
    r.counts.led = n ?? (/anzeige|display|indicator/.test(leds) ? 4 : 1)
    if (n) known.add('counts.led')
  }
  // Strom je Last: „je 2 A", „2A", „500 mA"
  for (const m of t.matchAll(/(\d+(?:[.,]\d+)?)\s*(ma|a|amp(?:ere)?)(?![a-zäöüß])/g)) {
    if (m[2] === 'ma' && num(m[1]) === 20 && inSignalRange(t, m.index!, /(?:^|[^\d.,])[04]\s*-\s*$/)) continue   // „4-20 mA" ist ein Signal, kein Laststrom
    const a = num(m[1]) / (m[2] === 'ma' ? 1000 : 1)
    if (a > 0 && a <= 50 && f.has('load')) { r.loadCurrent = r2(a); known.add('loadCurrent') }
  }

  // Spannungen: Eingang, Motor oder gewünschte Schiene – je nach dem nächsten Stichwort
  // Kandidaten für den Eingang sammeln; gewählt wird der mit dem nächsten Versorgungs-Stichwort, ohne Stichwort der erste
  // („LED-Streifen 12 V, Netzteil 24 V" → 24 V)
  const vinCand: { v: number; dp: number; battery: boolean; at: number }[] = []
  for (const m of t.matchAll(/(\d+(?:[.,]\d+)?)\s*-?\s*(?:v|volt)(?![a-zäöüß])/g)) {   // auch „6-V-Motor"
    const v = num(m[1]), a = m.index!, b = a + m[0].length
    if (!(v > 0 && v <= 60) || ((v === 5 || v === 10) && inSignalRange(t, a))) continue   // „0-10 V" ist ein Signalbereich, „0-24 V" nicht
    const ctx = t.slice(Math.max(0, a - 25), b + 25)
    const dp = nearest(t, POWER_CUE, a, b), dm = nearest(t, MOTOR_CUE, a, b)
    if (dm >= 0 && (dp < 0 || dm < dp)) { r.motorVoltage = v; known.add('motorVoltage'); continue }
    if (v >= 3 && v <= 3.6 && !BATTERY_RE.test(ctx)) { r.rails.push(3.3); continue }
    if (v === 5 && /ausgang|schiene|rail|output|für|for|servo|ws2812|neopixel/.test(ctx) && !/usb/.test(ctx)) { r.rails.push(5); known.add('rails'); continue }
    vinCand.push({ v, dp, battery: BATTERY_RE.test(ctx), at: b })
  }
  // Korrektur im Satz („12 V, äh nee, doch 24 V"): die verworfene Angabe zählt nicht
  for (let i = vinCand.length - 2; i >= 0; i--) {
    const between = t.slice(vinCand[i].at, vinCand[i + 1].at - 6)
    if (/\b(?:äh|ähm|nee|nein|doch|quatsch|sorry|korrektur|ich meine|i mean|eigentlich|besser gesagt|stimmt nicht)\b/.test(between)) vinCand.splice(i, 1)
  }
  const cued = vinCand.filter(c => c.dp >= 0).sort((x, y) => x.dp - y.dp)
  const pick = cued[0] ?? vinCand[0]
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
    if (battery && vin <= 4.5) r.power = range('battery', vin)
    else if (usb && vin <= 5.5 && !/netzteil|supply|klemme|terminal|dc[- ]?buchse|hutschiene/.test(t)) r.power = range('usb', 5)
    else r.power = range('dc', vin, vinBattery || (battery && !/netzteil|supply/.test(t)))
    known.add('power')
  } else if (battery) { r.power = range('battery', 3.7); known.add('power') }
  else if (usbPower || usb) { r.power = range('usb', 5); known.add('power') }
  if (/\b5\s*v\b/.test(t) && /(5\s*v)[^.]{0,15}(ausgang|schiene|rail|output)/.test(t)) { r.rails.push(5); known.add('rails') }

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
  if (present(t, 'spannung\\w*\\s+(?:messen|überwachen|überwachung|erfassen|messung)|spannungsmess\\w*|spannungsüberwach\\w*|akku-?stand\\w*|akkuspannung\\s+messen|batteriestand\\w*|ladezustand|unterspannungs\\w*|battery\\s+(?:level|monitor\\w*)|voltage\\s+(?:monitor\\w*|sens\\w*|measure\\w*)')) x.add('vsense')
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
  }
  if (x.size) { r.extras = [...x]; known.add('extras') }

  r.features = [...f]
  if (f.size || known.has('mcu')) known.add('features')
  // ausdrücklich nicht gewünscht: das Modell darf es nicht wieder hinzufügen
  const NEG_KEYS: [Feature, string][] = [['wifi', 'wlan|wi-?fi|bluetooth|funk(?!tion)'], ['can', '\\bcan\\b'], ['rs485', 'rs-?485|modbus'], ['i2c', 'i2c|i²c'], ['motor', 'motor'], ['led', '\\bleds?\\b|status-?led'], ['load', 'relais|relay|ventil|pumpe|l[üu]fter'], ['usb-serial', 'usb[- ]?(?:seriell|serial|uart)'], ['lipo', 'akku|li-?ion|lipo|laden']]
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
  if (!k.has('mcu') && req.features.some(f => NEEDS_MCU.includes(f)))
    q.push({ field: 'mcu', question: 'Soll ein Mikrocontroller (ESP32-S3 mit WLAN und Bluetooth) die Funktionen steuern?', options: ['Ja, ESP32-S3', 'Nein, ohne Mikrocontroller'] })
  // Motorspannung nur, wenn der Eingang nicht direkt zum DRV8833 passt (sonst laufen die Motoren aus dem Eingang)
  if (req.features.includes('motor') && !k.has('motorVoltage') && (!k.has('power') || !inDrv(req.power.vMin, req.power.vMax)))
    q.push({ field: 'motorVoltage', question: 'Mit welcher Spannung laufen die Motoren?', options: ['3,7 V (Li-Ion)', '5 V', '6 V', '9 V'] })
  if (req.features.includes('load') && !k.has('loadCurrent'))
    q.push({ field: 'loadCurrent', question: 'Wie viel Strom zieht eine Last (Ventil, Lüfter, LED-Streifen …) höchstens?', options: ['bis 0,5 A', 'bis 1 A', 'bis 2 A', 'bis 3 A'] })
  return q.slice(0, 4)
}

/** Erste Zahl im Text (Komma oder Punkt), sonst undefined. */
const firstNum = (s: string) => { const m = /(\d+(?:[.,]\d+)?)/.exec(s); return m ? num(m[1]) : undefined }

/** Übernimmt eine Antwort – eine der angebotenen Optionen oder freien Text. */
export function applyAnswer(req: Requirements, field: string, answer: string): Requirements {
  const a = answer.trim(), t = a.toLowerCase()
  const r: Requirements = { ...req, power: { ...req.power }, counts: { ...req.counts }, board: { ...req.board }, rails: [...req.rails], features: [...req.features] }
  const v = firstNum(t)
  switch (field) {
    case 'power': {
      if (/akku|batter|li-?ion|li-?po|lipo|18650|zelle|cell/.test(t) && (v === undefined || v <= 4.5)) r.power = range('battery', 3.7)
      else if (/usb/.test(t) && (v === undefined || v <= 5.5)) r.power = range('usb', 5)
      else if (v !== undefined) r.power = range('dc', v, /akku|batter/.test(t))
      else return normalize(merge(r, a))
      break
    }
    case 'mcu':
      r.mcu = /^(nein|no|ohne|kein)|without|ohne\s+(mikro)?controller/.test(t) ? 'none' : /^(ja|yes|j\b|y\b)|esp|controller|mcu/.test(t) ? 'esp32s3' : r.mcu
      break
    case 'motorVoltage': if (v !== undefined && v > 0) r.motorVoltage = clamp(v, 1, 48); break
    case 'loadCurrent': if (v !== undefined && v > 0) r.loadCurrent = r2(clamp(/ma\b/.test(t) ? v / 1000 : v, 0.01, 20)); break
    case 'qty': if (v !== undefined) r.qty = clamp(Math.round(v), 1, 10000); break
    case 'counts.led': case 'counts.load': case 'counts.motor': {
      const n = /^\d/.test(t) ? v : toNum(t.split(/\s+/)[0])
      if (n !== undefined && Number.isFinite(n)) r.counts[field.slice(7) as 'led'] = clamp(Math.round(n), 0, 16)
      break
    }
    case 'rails': r.rails = [...t.matchAll(/(\d+(?:[.,]\d+)?)/g)].map(m => num(m[1])).filter(x => x > 0 && x <= 24); break
    case 'name': if (a) r.name = a.slice(0, 40); break
    default: return normalize(merge(r, a))
  }
  return normalize(r)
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
    else if (k === 'loadCurrent') out.loadCurrent = p.req.loadCurrent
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
    if (req.counts.motor > 4) block(`${req.counts.motor} Motoren: mehr als zwei Treiber (4 Kanäle) sind im Entwurf nicht vorgesehen.`)
  }
  if (f.has('load') && (req.loadCurrent ?? 0) > LIMITS.lowsideA) block(`Laststrom ${de(req.loadCurrent!)} A je Ausgang: Der AO3400A im SOT-23 schafft dauerhaft etwa 3 A – darüber einen MOSFET im DPAK oder ein Relais einplanen.`)
  if (f.has('lipo') && source === 'dc' && vMax > LIMITS.mcp73831Max) block(`Der Laderegler MCP73831 verträgt höchstens 6 V am Eingang; bei ${de(vMax)} V Versorgung braucht er 5 V aus einem eigenen Regler oder von USB.`)
  if (f.has('usb-serial') && req.mcu === 'esp32s3') note('Der ESP32-S3 hat USB eingebaut (Programmieren und serielle Ausgabe) – ein USB-Seriell-Wandler ist dafür nicht nötig.')
  if (f.has('wifi') && req.mcu === 'none') block('WLAN/Bluetooth braucht einen Mikrocontroller.')
  if (req.mcu === 'none' && req.features.some(x => NEEDS_MCU.includes(x))) note('Ohne Mikrocontroller bleiben die Steuereingänge (LEDs, Lasten, Busse) offen und führen nur auf Anschlüsse.')
  // wie plan.ts: je Motor IN1/IN2, dazu einmal MOT_SLEEP und MOT_FAULT für alle Treiber
  const nMot = f.has('motor') ? Math.min(req.counts.motor, 4) : 0
  const x = new Set(req.extras ?? [])
  const gpio = req.counts.led + req.counts.load + (nMot > 0 ? 2 * nMot + 2 : 0) + (f.has('can') ? 2 : 0) + (f.has('rs485') ? 3 : 0) + (f.has('i2c') ? 2 : 0)
    + (x.has('inputs') ? req.counts.input ?? 0 : 0) + (x.has('button') ? req.counts.button ?? 0 : 0) + (x.has('vsense') ? 1 : 0) + (x.has('signal') ? 1 : 0)
  if (req.mcu === 'esp32s3' && gpio > SAFE_GPIO_COUNT) block(`${gpio} Signale, aber nur ${SAFE_GPIO_COUNT} sichere GPIOs am ESP32-S3 – Port-Erweiterung (z. B. über I²C) nötig.`)
  if (x.has('protect') && source !== 'dc') note('Eingangsschutz (Sicherung und TVS) gibt es nur für einen Gleichspannungseingang an der Klemme – bei USB schützt schon die ESD-Diode der Buchse.')
  if (x.has('busprotect') && !f.has('can') && !f.has('rs485')) note('Busschutz braucht CAN oder RS-485 – ohne Bus nicht eingesetzt.')
  if (f.has('crystal') && req.mcu === 'esp32s3') note('Das ESP32-S3-Modul hat seinen Quarz eingebaut; ein zusätzlicher Quarz ist nicht nötig.')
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
    mcu: { type: 'string', enum: ['esp32s3', 'none'] },
    features: { type: 'array', items: { type: 'string', enum: FEATURES } },
    counts: {
      type: 'object',
      properties: { led: { type: 'integer', minimum: 0 }, load: { type: 'integer', minimum: 0 }, motor: { type: 'integer', minimum: 0 } },
      required: ['led', 'load', 'motor']
    },
    loadCurrent: { type: 'number', description: 'Strom je Lastausgang in A' },
    motorVoltage: { type: 'number', description: 'Motorspannung in V' },
    board: {
      type: 'object',
      properties: { w: { type: 'number' }, h: { type: 'number' }, layers: { type: 'integer', enum: [2, 4] } }
    },
    qty: { type: 'integer', minimum: 1 }
  },
  required: ['name', 'summary', 'power', 'rails', 'mcu', 'features', 'counts', 'board', 'qty']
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

/**
 * Säubert beliebiges Modell-JSON: unbekannte Werte fallen weg, Zahlen werden begrenzt, fehlende Felder kommen aus fallback.
 * Nimmt auch einen JSON-Text (mit oder ohne ```-Zaun).
 * missing: Was das Modell als „fehlt im Baukasten" meldet, kommt zu fallback.missing dazu ('merge', Vorgabe) – entfernen
 * darf es nichts, was der Parser gefunden hat (Netzspannung!). 'replace' übernimmt die Liste des Modells ganz (Nachträge,
 * deren Änderung der Nutzer bestätigt).
 */
export function coerceRequirements(raw: unknown, fallback: Requirements, opt: { missing?: 'merge' | 'replace' } = {}): Requirements {
  let src: unknown = raw
  if (typeof raw === 'string') {
    const s = raw.replace(/^[\s\S]*?```(?:json)?/i, '').replace(/```[\s\S]*$/, '')
    const a = s.indexOf('{'), b = s.lastIndexOf('}')
    try { src = a >= 0 && b > a ? JSON.parse(s.slice(a, b + 1)) : {} } catch { src = {} }
  }
  const o = obj(src), fb = fallback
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
    mcu: /none|kein|ohne|^no/.test(mcuRaw) ? 'none' : /esp/.test(mcuRaw) ? 'esp32s3' : fb.mcu,
    features: [...new Set(feats)],
    counts: { led: cnt(c.led, fb.counts.led, 16), load: cnt(c.load, fb.counts.load, 8), motor: cnt(c.motor, fb.counts.motor, 4) },
    board,
    qty: qty !== undefined ? clamp(Math.round(qty), 1, 10000) : fb.qty
  }
  if (lc !== undefined && lc > 0) out.loadCurrent = r2(clamp(lc, 0.01, 20)); else if (fb.loadCurrent !== undefined) out.loadCurrent = fb.loadCurrent
  if (mv !== undefined && mv > 0) out.motorVoltage = r2(clamp(mv, 1, 48)); else if (fb.motorVoltage !== undefined) out.motorVoltage = fb.motorVoltage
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
