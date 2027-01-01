// Was ein Baustein höchstens aufnimmt: Eigenverbrauch und der Strom, den seine Ausgänge abgeben können. Belegt ist das nur für aufgezählte Typen
// und Reihen kleiner Bausteine. Wörter aus der Beschreibung („Operational Amplifier", „Buffer") reichen nicht: Es gibt sie auch mit 5 A am Ausgang.
import { icLoad, opModel } from '../sim/models'

export interface IcDraw {
  /** Eigenverbrauch (mA), typisch und höchstens */ typ: number; max: number
  /** alle Ausgänge zusammen, höchstens (A) */ out: number
  /** ein Ausgang, höchstens (A) */ pin: number
  what: string
  /** Typ sicher erkannt: Die Werte sind eine Obergrenze. Sonst nur eine übliche Größe */ sure: boolean
  /** Die Obergrenze gehört zu diesem Typ (Datenblatt oder Eintrag der Reihe). Fehlt das Feld, ist sie nur die übliche Größe der Bausteinart: Sie darf angesetzt werden, aber keine Frage schließen */ proven?: true
  /** Größe der Bausteinart nur geschätzt (Funkbausteine, Audiowandler: je nach Betrieb und Typ sehr verschieden): Die Leistung wird angesetzt, die Frage danach bleibt */ guess?: true
  /** Ausgänge gegen Masse oder Versorgung geschaltet (Logik, Mikrocontroller): Im Baustein fallen höchstens 0,5 V ab, nicht die ganze Versorgung */ logic?: true
  /** max ist nur eine übliche Größe (das Doppelte des typischen Werts oder allein aus der Beschreibung), keine Obergrenze */ usual?: true
}
/** Verstärker mit kleinem Ausgangsstrom (bis etwa 80 mA). Die Leistungstypen derselben Reihe (OPA541, 544, 547 bis 552, 561, 564, 567, 569, 593) fehlen mit Absicht */
const SMALL_OP = /OPA[1-4]?(134|604|27|37|197|171|188|192|205|209|210|211|227|228|234|237|241|251|277|314|316|317|320|322|325|328|330|333|335|336|340|344|347|348|350|353|354|364|365|374|376|378|379|388|391|627|637|656|657|690|691|695|700|703|704|725|727|735|743|830|835|836|846|847|855|857|858|859|1602|1604|1611|1612|1642|1652|1656|1678|1679|1688|1692)(?!\d)|TL0[678]\d|LM(358|324|2904|2902|258|224|741)|MCP60\d|NE5532|NE5534|RC4558|LMV3(21|24|58)|TLV2(171|172|174|37\d|46\d|77\d|78\d)|AD8\d{3}/
/** Übliche Stromaufnahme nach Typ, mA (typisch, höchstens), Strom aller Ausgänge und eines Ausgangs (A). Richtwerte: Größenordnung aus Datenblättern dieser Reihen, nicht für den einzelnen Typ nachgelesen */
const TYPES: [RegExp, number, number, number, number, string][] = [
  [/TLV80\d|TPS38\d|APX8\d\d|MAX8(03|09|1\d)|MCP1(0|1|3)\d(?!\d)/, 0.01, 0.1, 0.02, 0.02, 'Spannungswächter'],
  [/INA(1[89]|2[0-4])\d|MAX4080/, 0.3, 1.5, 0.03, 0.03, 'Strommessverstärker'],
  [/LM[123]11(?!\d)/, 5, 7.5, 0.05, 0.05, 'Komparator LM311'],
  [/LMV72\d\d|TLV(170\d|340\d|350\d)|MCP65\d\d/, 0.5, 5, 0.05, 0.05, 'Komparator'],
  [/[SU][GC][123]52[45]|KA7500|TL[45]94|UC[123]8[24]\d/, 14, 20, 0.4, 0.2, 'PWM-Baustein'],
  [/ISO7\d|ISO15|ADUM[12][1-4]\d\d|SI86/, 5, 20, 0.04, 0.02, 'Digitalisolator'],
  [/SN65HVD|TJA1|MAX3?485|SP3485|IS3082|SN75176/, 10, 70, 0.07, 0.07, 'Bus-Treiber'],
  [/74(HC|HCT|AHC|AHCT|LVC|AUP|LV|AC|ACT|VHC)T?[12]?G?\d|CD4\d{3}/, 0.5, 10, 0.1, 0.04, 'Logikbaustein'],
  [/W25Q|GD25|AT24|24[CL]C?\d/, 4, 25, 0.02, 0.02, 'Speicher'],
  [/MAX1704|DW01|FS312/, 0.01, 0.1, 0.01, 0.01, 'Akkuwächter'],
  [/LIS2|LIS3|MPU\d|BM[EPI]\d|SHT\d|TMP\d/, 0.3, 3, 0.02, 0.02, 'Sensor'],
  [/MAX318\d\d|ADS\d{3}|MCP3\d|HX711/, 1.5, 15, 0.03, 0.03, 'Wandlerbaustein'],
  [/SX12[67]\d|LLCC68|RFM9\d/, 10, 130, 0.02, 0.02, 'Funkbaustein'],
  [/PCM(51|17|18|42)\d\d|CS4[23]\d\d|ES8\d{3}|WM8\d{3}|AK4[45]\d\d/, 25, 60, 0.05, 0.05, 'Audiowandler'],
  [/ATM90/, 13, 20, 0.05, 0.02, 'Energiezähler'],
  [/PE42\d\d|SKY13\d|BGS\d/, 0.02, 0.2, 0, 0, 'HF-Schalter'],
  [/MAX-M\d|NEO-\d|(?<![A-Z])L[78]6[A-Z]?(?!\d)/, 25, 70, 0.05, 0.02, 'Satellitenempfänger'],
  [/PC8[1-4]7|EL8[1-4]7|EL357|LTV-?(8[1-4]7|357)|TLP(18[1-5]|29\d|52[1-4]|62\d|78\d)(?!\d)|4N[23]\d|CNY17/, 5, 50, 0.01, 0.05, 'Optokoppler'],
  [SMALL_OP, 2, 10, 0.16, 0.08, 'Operationsverstärker']
]
/** Dieselben Arten, nur am Text der Beschreibung erkannt: eine übliche Größe, keine Obergrenze */
const WORDS: [RegExp, number, number, string][] = [
  [/SUPERVISOR/, 0.01, 0.1, 'Spannungswächter'], [/CURRENT.SENSE/, 0.3, 1.5, 'Strommessverstärker'], [/COMPARATOR/, 0.5, 5, 'Komparator'], [/PWM.CONTROLLER|AC-DC CONTROLLER/, 14, 20, 'PWM-Baustein'],
  [/DIGITAL ISOLATOR/, 5, 20, 'Digitalisolator'], [/TRANSCEIVER/, 10, 70, 'Bus-Treiber'], [/LOGIC GATE|INVERTER|BUFFER|COUNTER|FLIP.?FLOP|SHIFT REGISTER|MULTIPLEXER/, 0.5, 10, 'Logikbaustein'],
  [/FLASH|EEPROM/, 4, 25, 'Speicher'], [/ACCELEROMETER|TEMPERATURE SENSOR|HUMIDITY/, 0.3, 3, 'Sensor'], [/ADC|DAC(?!\w)/, 1.5, 15, 'Wandlerbaustein'], [/ENERGY METERING/, 13, 20, 'Energiezähler'],
  [/CHARGE PUMP|SGM3110|TPS6040|LM2776|MAX660|ICL7660/, 0.5, 8, 'Ladungspumpe'], [/RF SWITCH/, 0.02, 0.2, 'HF-Schalter'], [/GNSS|GPS/, 25, 70, 'Satellitenempfänger'], [/OPA\d|LMV3\d|TLV2\d{3}|OPERATIONAL|INPUT AMPLIFIER/, 2, 10, 'Operationsverstärker']
]
/** Eigenverbrauch aus dem Datenblatt, mA (typisch, höchstens), je Baustein ohne Last. Stand 2026-12-31 */
const DATA: [RegExp, number, number, string][] = [
  [/UCC2752[34]/, 0.7, 1, 'Datenblatt UCC27524A (TI, 06/2024), Seite 5'],
  [/[SU][GC][123]525/, 14, 20, 'Datenblatt SG3525A (onsemi, Rev. 7), Seite 5'],
  [/LM[123]11(?!\d)/, 5.1, 7.5, 'Datenblatt LM311 (TI, 03/2017), Seite 6'],
  [/LM[123]?[23]39(?!\d)|LM2901/, 0.8, 2, 'Datenblatt LM339 (TI, 05/2025), Seite 10'],
  [/LM[123]?[23]93(?!\d)|LM2903/, 0.55, 2.5, 'Datenblatt LM393 (TI, 04/2025), Seite 8'],
  [/TL072/, 2.8, 5, 'Datenblatt TL072 (ST, Rev. 8), Seite 5, zwei Verstärker'],
  [/IRS209[25]7/, 1, 4, 'Datenblatt IRS20957S (Infineon), Seite 7']
]
/** Strom eines Signalausgangs (A): übliche Grenze von Mikrocontrollern und Logik (Richtwert); alle Ausgänge eines Mikrocontrollers zusammen höchstens etwa 0,2 A */
const PIN_A = 0.04, MCU_OUT = 0.2
/** text: Wert und Bestellnummer; more: Beschreibung oder Katalogart, nur für die übliche Größe */
export function icDraw(text: string, more = ''): IcDraw | undefined {
  const t = text.toUpperCase(), sheet = DATA.find(([re]) => re.test(t)), k = TYPES.find(([re]) => re.test(t)), op = opModel(text), logic = k && /Logik|isolator|Speicher|Sensor|Spannungsw|Energie|Komparator/.test(k[5]) ? { logic: true as const } : {}
  if (sheet) return { typ: sheet[1], max: sheet[2], what: sheet[3], out: k?.[3] ?? (op?.comp ? 0.08 : op ? 0.16 : 0), pin: k?.[4] ?? (op ? 0.08 : 0), sure: !!(k || op), proven: true, ...logic, ...(op?.comp ? { logic: true as const } : {}) }
  if (op) { const n = /324|339|2901|2902|0[678]4|6004/.test(op.name) ? 4 : 2; return { typ: op.iq * 1000 * n, max: Math.max(2 * op.iq * 1000 * n, k?.[2] ?? 2), ...(k ? { proven: true as const } : { usual: true as const }), what: `Ruhestrom ${op.name}`, out: op.comp ? 0.08 : 0.16, pin: op.comp ? 0.02 : 0.08, sure: true, ...(op.comp ? { logic: true as const } : {}) } }
  const l = icLoad(text, undefined, undefined)
  if (l) return { typ: l.i.typ, max: l.i.max ?? Math.max(2 * l.i.typ, k?.[2] ?? 0), ...(l.i.max === undefined && !k ? { usual: true as const } : { proven: true as const }), what: `Stromaufnahme (${l.note})`, out: k?.[3] ?? MCU_OUT, pin: k?.[4] ?? PIN_A, sure: true, logic: true }
  if (k) return { typ: k[1], max: k[2], what: `übliche Stromaufnahme, ${k[5]}`, out: k[3], pin: k[4], sure: true, ...logic, ...(/^(Funkbaustein|Audiowandler)$/.test(k[5]) ? { guess: true as const } : {}) }
  const w = WORDS.find(([re]) => re.test(`${t} ${more.toUpperCase()}`)); return w ? { typ: w[1], max: w[2], what: `übliche Stromaufnahme, ${w[3]}`, out: Infinity, pin: Infinity, sure: false, usual: true } : undefined
}
