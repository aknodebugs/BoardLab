// Anschlusswissen für die Prüfung Chip für Chip (chipReview.ts): Eingänge von Logikbausteinen, Kanäle von Operationsverstärkern,
// Schutz-Arrays mit VBUS-Anschluss, verlangte Kondensatoren, Freigabe-Eingänge. Jede Zeile nennt ihre Quelle; „nachgelesen" heißt, das
// Dokument lag beim Eintragen vor. Was hier fehlt, bleibt in der Prüfung „nicht geprüft".
import { gelesen, NOT_READ } from '../parts/origin'

// ---------------------------------------------------------------- CMOS-Logik
export const SRC_CMOS = 'TI SCBA004E „Implications of Slow or Floating CMOS Inputs", Kap. 1, und Fußnote (1) der TI-Logikdatenblätter („All unused inputs … must be held at VCC or GND", z. B. SN74LVC1G125, SCES223U) (nachgelesen 2026-12-25)'
/** Eingänge nach Pinnummer; die Zählung ist bei DIP, SO und TSSOP aller Hersteller gleich. [Funktionsnummern, Pinzahl, Eingänge] */
const LOGIC: [RegExp, number, string][] = [
  [/^(00|08|32|86|132|03|09|38)$/, 14, '1 2 4 5 9 10 12 13'], [/^(02)$/, 14, '2 3 5 6 8 9 11 12'], [/^(04|05|06|07|14|17|34)$/, 14, '1 3 5 9 11 13'], [/^(10|11|27)$/, 14, '1 2 3 4 5 9 10 11 13'],
  [/^(125|126)$/, 14, '1 2 4 5 9 10 12 13'], [/^74$/, 14, '1 2 3 4 10 11 12 13'], [/^138$/, 16, '1 2 3 4 5 6'], [/^157$/, 16, '1 2 3 5 6 10 11 13 14 15'], [/^164$/, 14, '1 2 8 9'], [/^165$/, 16, '1 2 3 4 5 6 10 11 12 13 14 15'],
  [/^595$/, 16, '10 11 12 13 14'], [/^(240|241|244)$/, 20, '1 2 4 6 8 11 13 15 17 19'], [/^(273|374)$/, 20, '1 3 4 7 8 11 13 14 17 18'], [/^(541|540|573|574)$/, 20, '1 2 3 4 5 6 7 8 9 19'], [/^245$/, 20, '1 19']
]
/** Einzelgatter 74xx1Gnn in SOT-23-5/SC-70-5: Eingänge nach Pinnummer (Pin 3 GND, 4 Ausgang, 5 VCC) */
const ONE: [RegExp, string][] = [[/^(00|02|08|32|86|125|126)$/, '1 2'], [/^(04|05|06|07|14|17|34)$/, '2']]
export interface LogicInputs { pins: string[]; family: string }
/** Eingänge eines erkennbaren CMOS-Bausteins mit dieser Pinzahl; undefined = nicht hinterlegt. LS, ALS und F (TTL, offen = High) und Typen mit Bus-Hold gehören nicht dazu. */
export function logicInputs(text: string, pins: number): LogicInputs | undefined {
  const t = text.toUpperCase().replace(/[\s_-]/g, ''), m = /74(HCT|HC|AHCT|AHC|LVCH?|LVT?|ACT|AC|VHCT?|AUP|LV)(1G|2G|3G)?(\d{2,4})/.exec(t)
  if (!m || /H$/.test(m[1])) return undefined
  if (m[2] === '1G') { const r = pins === 5 ? ONE.find(([re]) => re.test(m[3])) : undefined; return r && { pins: r[1].split(' '), family: `74${m[1]}` } }
  const r = m[2] ? undefined : LOGIC.find(([re, n]) => n === pins && re.test(m[3])); return r && { pins: r[2].split(' '), family: `74${m[1]}` }
}

// ---------------------------------------------------------------- Operationsverstärker
export const SRC_OPV = 'TI SBOA204A „How to Properly Configure Unused Operational Amplifiers": Eingänge und Ausgang nicht offen lassen, den Kanal als Folger an eine Spannung im Eingangsbereich legen (nachgelesen 2026-12-25)'
/** Doppel- und Vierfachtypen mit genormter Belegung, die sim/models.ts nicht kennt */
export const OPV_DUAL = /OPA2\d{3}|OPA22\d\d|AD8(6[0-9]2|0[0-9]2)|TLV90[0-9]2|TSV91[2]|LMV82[24]|MCP60[0-9]2|LM833|RC4558|NJM45\d\d|ADA4\d{3}-2/i, OPV_QUAD = /OPA4\d{3}|TLV90[0-9]4|MCP60[0-9]4|ADA4\d{3}-4/i

// ---------------------------------------------------------------- Schutz-Arrays mit Dioden nach VBUS
export const SRC_VSAFE = 'USB Type-C Cable and Connector Specification 1.3, 4.5.2.2.8.2: Die Quelle schaltet VBUS erst ein, wenn VBUS bei vSafe0V liegt (nachgelesen 2026-12-25); vSafe0V = höchstens 0,8 V (USB Power Delivery, zitiert im TI-Datenblatt TPS25751)'
export const VSAFE0 = 0.8
/** Dioden der Datenleitungen zum VBUS-Anschluss leiten, sobald eine Leitung höher liegt als VBUS. [Typ, Pin zu VBUS, Leitungspins] nach Pinnummer im SOT-23-6 bzw. SOT-143 */
export const STEER: [RegExp, string, string[], string][] = [
  [/USBLC6-?[24]|SRV05-?4|IP4220|D1213A-?04|PUSBLC6/i, '5', ['1', '3', '4', '6'], 'ST USBLC6-2 (Rev. 3), Bild 1 „Functional diagram" und „rail to rail topology", VF höchstens 1,1 V bei 10 mA (nachgelesen 2026-12-25)'],
  [/PRTR5V0U2/i, '4', ['2', '3'], `Nexperia PRTR5V0U2X: ${NOT_READ}`]
]

// ---------------------------------------------------------------- verlangte Kondensatoren
export interface PinCap { re: RegExp; pin: RegExp; /** Pinnummer, wenn die Platine keine Namen nennt: [Pinzahl ohne Kühlfläche, Pin] */ num?: [number, string]; /** wohin: Masse oder Anschluss */ to: 'gnd' | RegExp; farad: number; /** an der Versorgung statt am Kondensator erlaubt */ tied?: boolean; why: string; src: string }
export const PIN_CAPS: PinCap[] = [
  { re: /CH340[CGBETNK]/i, pin: /^V3$/, num: [16, '4'], to: 'gnd', farad: 4.7e-9, tied: true, why: 'V3 ist der Ausgang des eingebauten 3,3-V-Reglers für den USB-Teil. Bei 3,3 V Versorgung wird V3 mit VCC verbunden.', src: gelesen('WCH CH340 (Datenblatt 1)', 'Pin V3: 4,7 bis 20 nF nach Masse, bei 3,3 V an VCC') },
  { re: /DRV8833/i, pin: /^VINT$/, to: 'gnd', farad: 2.2e-6, why: 'VINT ist die innere Versorgung des Treibers.', src: gelesen('TI DRV8833 (SLVSAR1E)', '„Pin Functions": 2,2 µF nach Masse') },
  { re: /DRV8833/i, pin: /^VCP$/, to: /^VM$/, farad: 10e-9, why: 'Die Ladungspumpe erzeugt daran die Gate-Spannung der oberen Transistoren.', src: gelesen('TI DRV8833 (SLVSAR1E)', '„Pin Functions": 10 nF nach VM') },
  { re: /DRV8825/i, pin: /^V3P3OUT$/, to: 'gnd', farad: 0.47e-6, why: 'V3P3OUT ist der Ausgang des eingebauten Reglers.', src: gelesen('TI DRV8825 (SLVSA73F)', '„Pin Functions": 0,47 µF nach Masse') },
  { re: /DRV8825/i, pin: /^VCP$/, to: /^VM[AB]?$/, farad: 0.1e-6, why: 'Die Ladungspumpe erzeugt daran die Gate-Spannung der oberen Transistoren.', src: gelesen('TI DRV8825 (SLVSA73F)', '„Pin Functions": 0,1 µF nach VM') },
  { re: /W5500/i, pin: /^TOCAP$/, num: [48, '20'], to: 'gnd', farad: 4.7e-6, why: 'TOCAP stützt die Referenz des PHY.', src: gelesen('WIZnet W5500 (V1.0.2)', '„Pin Descriptions": 4,7 µF') },
  { re: /W5500/i, pin: /^1V2O$/, num: [48, '22'], to: 'gnd', farad: 10e-9, why: '1V2O ist der Ausgang des Kernreglers.', src: gelesen('WIZnet W5500 (V1.0.2)', '„Pin Descriptions": 10 nF') }
]

// ---------------------------------------------------------------- Freigabe-, Reset- und Schlafeingänge
export interface CtlPin { re: RegExp; pin: RegExp; /** Pegel bei offenem Pin */ open: 'aus' | 'an' | 'undefiniert'; /** höchste Spannung am Pin */ max?: number; why: string; src: string }
export const CTL: CtlPin[] = [
  { re: /TPS54331/i, pin: /^(EN|ENABLE)$/, open: 'an', max: 6, why: 'EN verträgt höchstens 6 V, auch wenn der Eingang 28 V verträgt.', src: gelesen('TI TPS54331 (SLVS839H)', 'Tab. „Absolute Maximum Ratings": EN −0,3 bis 6 V; offen eingeschaltet') },
  { re: /TPS54360/i, pin: /^(EN|ENABLE)$/, open: 'an', max: 8.4, why: 'EN verträgt höchstens 8,4 V.', src: gelesen('TI TPS54360 (SLVSBB4G)', 'Kap. 6.1 und Text zur Unterspannungsschwelle: EN höchstens 8,4 V; offen eingeschaltet') },
  { re: /DRV8833/i, pin: /^N?SLEEP$/, open: 'aus', max: 7, why: 'nSLEEP hat einen eingebauten Pull-down: Ohne High-Pegel bleibt der Treiber im Schlafzustand.', src: gelesen('TI DRV8833 (SLVSAR1E)', '„Pin Functions" und Tab. „Electrical Characteristics": RPD an nSLEEP') },
  { re: /DRV8825/i, pin: /^N?(SLEEP|RESET)$/, open: 'aus', max: 7, why: 'Der Eingang hat einen eingebauten Pull-down: Ohne High-Pegel sind die Ausgänge abgeschaltet.', src: gelesen('TI DRV8825 (SLVSA73F)', '„Pin Functions": nRESET und nSLEEP mit Pull-down') },
  { re: /[TP]CA9548/i, pin: /^N?RE?SE?T$/, open: 'undefiniert', why: 'Der Baustein hat hier keinen eigenen Pull-up.', src: gelesen('TI TCA9548A (SCPS207)', 'Anwendungshinweis: RESET über einen Pull-up an VCC legen') },
  { re: /TX[BS]010[1-8]/i, pin: /^OE$/, open: 'undefiniert', why: 'Ohne festen Pegel ist offen, ob der Pegelwandler überhaupt durchschaltet.', src: gelesen('TI TXB0104 (SCES650)', '„Power Supply Recommendations": OE über einen Pull-down nach Masse, freigeben erst mit beiden Versorgungen') }
]
/** Eingänge mit eingebautem Pull-down oder Basiswiderstand: offen erlaubt, der Ausgang bleibt aus */
export const PULLED: [RegExp, RegExp, string][] = [
  [/DRV8833/i, /^[AB]IN[12]$/, gelesen('TI DRV8833 (SLVSAR1E)', '„Pin Functions": Internal pulldown')], [/DRV8871/i, /^IN[12]$/, gelesen('TI DRV8871', 'Tab. „Pin Functions": internal pulldowns')],
  [/DRV8825/i, /^(STEP|DIR|MODE\d|N?ENBL)$/, gelesen('TI DRV8825 (SLVSA73F)', '„Pin Functions": Internal pulldown')], [/ULN[02]?200[34]|ULN2803/i, /^([1-8]B|IN?\d)$/, gelesen('TI ULN2003A (SLRS027T)', '2,7 kΩ in Reihe zur Basis; offen gesperrt')]
]
/** Gate-Treiber mit hochohmigen Eingängen: unbenutzte Eingänge gehören an Masse */
export const DRIVER_IN: [RegExp, RegExp, string][] = [[/TC442[5-8]|MCP14E?\d/i, /^IN?_?[AB]$/, gelesen('Microchip TC4426/7/8 (DS20001422G)', 'Hinweis 2 zu „Package Types": Ground any unused driver input')]]

// ---------------------------------------------------------------- 5-V-Ausgänge
/** Bausteine, deren Ausgang bis zu ihrer Versorgung reicht: [Typ, Ausgangspin, Versorgungspin, Quelle] */
export const PUSH: [RegExp, RegExp, RegExp, string][] = [
  [/TJA1050|MCP2551|TJA1051(?!T?\/3)|SIT1050|PCA82C25/i, /^R(X|XD)?$/, /^V(CC|DD)$/, gelesen('NXP TJA1050 (Datenblatt)', 'Pin RXD: Ausgang bis VCC, IOH bei 0,7 · VCC')], [/(MAX|SP|ST|ADM|LTC|HTC)48[57]|SN75176|65HVD[01]\d(?!\d)/i, /^RO?$/, /^VCC$/, `Datenblätter der RS-485-Bausteine, VOH am Ausgang RO: ${NOT_READ}`],
  [/CH340[CGBETNK]/i, /^TXD$/, /^VCC$/, `WCH CH340, Pegel der Ein- und Ausgänge richten sich nach VCC: ${NOT_READ}`]
]
/** Eingänge, die höchstens etwa ihre Versorgung + 0,3 … 0,5 V vertragen (kein Pin 5-V-fest). STM32 und andere mit einzelnen 5-V-festen Pins stehen bewusst nicht hier. */
export const NOT_5V = /ESP32|ESP-?WROOM|ESP8266|RP2040|NRF5[123]|SAMD2\d|SAM[DE]5\d/i
/** USB-Seriell-Wandler: ihr Dateneingang liegt an einem Ausgang, der im Ruhezustand High ist */
export const UART_CHIP = /CH34\d|CH9102|CP210\d|FT23\d|PL2303|MCP2200/i
/** Lader sperren in Rückrichtung oder haben einen eigenen Akkuanschluss; für sie gilt die Body-Diode eines gewöhnlichen Reglers nicht */
export const CHARGER_RE = /TP405\d|LTC405\d|MCP738|BQ2\d|BL4054|CN3\d{3}|IP5\d{3}|SGM4\d{3}|NPM1300|AXP\d/i
