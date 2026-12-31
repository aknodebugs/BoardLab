// Passt der Pin zur Aufgabe? Analoge Signale an Pins ohne ADC, CAN, USART, I²C und SPI an Pins ohne diese Funktion, Betriebsart-Pins von
// Bausteinen (CSB, SDO, RS, OE …), zu hohe Spannung über einen Pull-up hinter einem Serienwiderstand und Lasten am Pin für Startmeldungen.
// Tabellen nur aus nachgelesenen Datenblättern. Controller ohne Tabelle und Funktionen ohne Regel stehen in pinsNotChecked() für release_check.
import type { Board, Footprint, Pad } from '../model'
import { isPin } from '../model'
import { netLeaf } from '../netNames'
import { coreNets } from '../parts/corePins'
import { espChip, ESP_RULES, isMcuName, MCU_SPECS, mcuSpec, pinIs } from '../parts/mcuPins'
import { gelesen, NOT_READ } from '../parts/origin'
import { ohmOf } from '../parts/resolve'
import { ADC, ADC_SRC, gpioOf } from './esp32'
import { fetNets, isFet, limitCtx, prefix, show, type LimitCtx } from './derating'
import { levelAtReset } from './strapping'
import { les, tools, type ValueCtx } from './valueRules'
import { zenerVolts } from './voltages'
import { isSolidState } from './coil'
import { relayModel } from '../sim/models'

const mix = (a: string[], b: string[], c: string[]) => a.flatMap(x => b.flatMap(y => c.map(z => [x, y, z])))
const RM = les('ST RM0008 (Rev. 21)', 'Kap. 9.3 „Alternate function I/O and debug configuration"'), DS = les('ST DS5319 (Rev. 20) STM32F103x8/xB', 'Tab. 5 „Pin definitions"'), G431 = les('ST DS12589 (Rev. 6) STM32G431', 'Tab. 12 und 13 „Alternate function"'), M328 = les('Microchip ATmega48A…328P (DS40002061B)', 'Kap. „Alternate Port Functions"')
/** Fest zugeordnete Funktionen: je Schnittstelle alle erlaubten Pinpaare, Reihenfolge wie in sig */
interface Bus { what: string; sig: string[]; sets: string[][]; /** ohne diese Pins geht es gar nicht (sonst nur langsam per Software) */ hard?: boolean; src: string }
interface McuPins { re: RegExp; name: string; adc: RegExp; adcText: string; src: string; bus: Bus[]; /** Schnittstellen, die der Chip nicht hat */ none?: string[] }
const MCUS: McuPins[] = [
  { re: /STM32F103/, name: 'STM32F103', adc: /^(PA[0-7]|PB[01]|PC[0-5])$/, adcText: 'PA0 bis PA7, PB0 und PB1 (bei großen Gehäusen auch PC0 bis PC5)', src: DS, bus: [
    { what: 'CAN', sig: ['CAN_TX', 'CAN_RX'], sets: [['PA12', 'PA11'], ['PB9', 'PB8'], ['PD1', 'PD0']], hard: true, src: `${RM}, Tab. 34: RX/TX auf PA11/PA12, umgelegt auf PB8/PB9, nur bei 100 und 144 Pins auf PD0/PD1` },
    { what: 'USART', sig: ['UART_TX', 'UART_RX'], sets: [['PA9', 'PA10'], ['PB6', 'PB7'], ['PA2', 'PA3'], ['PB10', 'PB11'], ['PC10', 'PC11'], ['PC12', 'PD2'], ['PD5', 'PD6'], ['PD8', 'PD9']], src: `${RM}, Tab. 52 bis 54` },
    { what: 'I²C', sig: ['SDA', 'SCL'], sets: [['PB7', 'PB6'], ['PB9', 'PB8'], ['PB11', 'PB10']], src: `${RM}, Tab. 55; ${DS}` },
    { what: 'SPI', sig: ['SCK', 'MISO', 'MOSI'], sets: [['PA5', 'PA6', 'PA7'], ['PB3', 'PB4', 'PB5'], ['PB13', 'PB14', 'PB15']], src: `${RM}, Tab. 56; ${DS}` }] },
  { re: /STM32G431C/, name: 'STM32G431 (48 Pins)', adc: /^(PA[0-7]|PB(0|1|2|11|12|14|15)|PF[01])$/, adcText: 'PA0 bis PA7, PB0 bis PB2, PB11, PB12, PB14, PB15, PF0 und PF1', src: G431, bus: [
    { what: 'CAN', sig: ['CAN_TX', 'CAN_RX'], sets: [['PA12', 'PA11'], ['PB9', 'PB8']], hard: true, src: G431 },
    { what: 'USART', sig: ['UART_TX', 'UART_RX'], sets: [['PA9', 'PA10'], ['PB6', 'PB7'], ['PA2', 'PA3'], ['PA14', 'PA15'], ['PB3', 'PB4'], ['PB10', 'PB11'], ['PB9', 'PB8'], ['PB11', 'PB10'], ['PC10', 'PC11'], ['PC4', 'PA10'], ['PC4', 'PB7']], src: G431 },
    { what: 'I²C', sig: ['SDA', 'SCL'], sets: [['PB7', 'PB8'], ['PB9', 'PB8'], ['PB7', 'PA15'], ['PB9', 'PA15'], ['PA14', 'PA15'], ['PA8', 'PA9'], ['PB5', 'PA8'], ['PC11', 'PA8'], ['PF0', 'PA9'], ['PA8', 'PC4'], ['PF0', 'PC4']], src: G431 },
    { what: 'SPI', sig: ['SCK', 'MISO', 'MOSI'], // SPI1, SPI2 und SPI3: Jede Leitung hat eigene Ausweichpins, alle Kombinationen innerhalb eines SPI sind erlaubt
      sets: [...mix(['PA5', 'PB3'], ['PA6', 'PB4'], ['PA7', 'PB5']), ...mix(['PB13', 'PF1'], ['PB14', 'PA10'], ['PB15', 'PA11']), ...mix(['PC10', 'PB3'], ['PC11', 'PB4'], ['PB5'])], src: `${G431}; Ausweichpins mit dem KiCad-Symbol STM32G431C_6-8-B_Ux verglichen` }] },
  { re: /ATMEGA(48|88|168|328)/, name: 'ATmega328P', adc: /^(PC[0-5]|ADC\d)$/, adcText: 'PC0 bis PC5, im TQFP auch ADC6 und ADC7', src: M328, none: ['CAN'], bus: [
    { what: 'USART', sig: ['UART_TX', 'UART_RX'], sets: [['PD1', 'PD0']], src: M328 }, { what: 'I²C', sig: ['SDA', 'SCL'], sets: [['PC4', 'PC5']], src: M328 }, { what: 'SPI', sig: ['SCK', 'MISO', 'MOSI'], sets: [['PB5', 'PB4', 'PB3']], src: M328 }] },
  // Digitale Schnittstellen kann der RP2040 mit PIO an jeden Pin legen
  { re: /RP2040|PICO(?!.?2)/, name: 'RP2040', adc: /^(GPIO2[6-9](_?ADC\d)?|GP2[6-9]|ADC\d)$/, adcText: 'GPIO26 bis GPIO29 (am Steckmodul bis GPIO28)', src: les('Raspberry Pi RP2040 Datasheet', 'Kap. „GPIO": GPIO26 bis GPIO29 auch als ADC-Eingang'), bus: [] }
]
/** Fertigmodule mit bekannter Pinspannung: Pegel (V), wie weit ein Pin darüber darf, und bei 5-V-festen Pins, wie weit die Messeingänge (ohne diese Eigenschaft) */
interface ReadyIo { v: number; over: number; adc?: number; /** GPIO-Nummern der Messeingänge dazu */ adcPin?: RegExp; /** Pins, deren Spannungsfestigkeit nicht belegt ist */ unsure?: RegExp; src: string }
const readyIo = (f: Footprint, role: (f: Footprint, p: Pad) => string): ReadyIo | undefined => {
  const t = nameOf(f), rp = MCU_SPECS.find(m => m.id === 'rp2040')!.io!, own = (what: string) => `Modulbeschreibung ${what}, Pegel der Anschlüsse; für die genaue Ausführung im Datenblatt nachsehen`
  // RP2350B (QFN-80, bis GPIO47) misst an GPIO40 bis 47, RP2350A und Pico 2 an GPIO26 bis 29 (Raspberry Pi Pico SDK, hardware/adc.h).
  // Ob GPIO26 bis 29 am RP2350B 5 V vertragen, ist nicht belegt: über 3,3 V deshalb nicht geprüft
  const big = /RP2350B/.test(t) || f.pads.some(p => /^GP(IO)?(3\d|4[0-7])(?!\d)/i.test(role(f, p)))
  if (/PICO.?2|RP2350/.test(t)) return { v: 3.3, over: 2.2, adc: rp.over, adcPin: big ? /ADC|^GP(?:IO)?4[0-7]/ : /ADC|^GP(?:IO)?2[6-9]/, ...(big ? { unsure: /^GP(?:IO)?2[6-9]/ } : {}), src: 'Raspberry Pi RP2350 Datasheet, Kap. 14.8.2: nur Pins mit Kennzeichnung FT vertragen 5 V, die Messeingänge nicht; Zahlen im Datenblatt nachsehen' }
  if (/PICO/.test(t) || /RP2040/.test(t) && /MODUL|XIAO|ZERO|NANO/i.test(`${f.value} ${f.lib}`)) return { v: 3.3, over: rp.over, src: `${rp.src.doc}, ${rp.src.where}, nachgelesen ${rp.src.checked}` }
  if (/XIAO/.test(t)) return { v: 3.3, over: 0.3, src: own('Seeed XIAO: 3,3 V') }
  if (/ARDUINO.?NANO/.test(t)) return /33|ESP32|BLE|CONNECT|MATTER/.test(t) ? { v: 3.3, over: 0.3, src: own('Arduino Nano 33, Nano ESP32, Nano Matter und Nano RP2040 Connect: 3,3 V') } : { v: 5, over: 0.5, src: own('Arduino Nano: 5 V, höchstens Versorgung + 0,5 V') }
  return undefined
}
/** Beschriftung der Steckplatinen: D0 … D13, A0 … A7 */
const BOARD_PIN = /^[DA]\d{1,2}$/
/** Netznamen von Messleitungen; Steuer- und Datenleitungen eines ADC-Bausteins gehören nicht dazu */
const ANALOG = /(^|[^A-Z])(NTC|PTC|PT100\d?|LDR|POTI?|ADC|AIN|ANA(LOG)?|[VI]_?SENSE|V?BAT_?(SENSE|MON|ADC|MEAS))\d*($|[^A-Z0-9])/i, CONTROL = /(CS|SS|SCK|S?CLK|SDA|SCL|MOSI|MISO|DIN|DOUT|SDI|SDO|DRDY|RDY|BUSY|INT|IRQ|ALERT|EN|RST|RESET|TX|RX|PWM|LED)\d*$/i
const CAN_CHIP = /HVD23\d|TJA10|MCP25[56]|SN65HVD|TCAN|MAX305|ISO1050|SIT1050|VP23\d/, RS_CHIP = /(MAX|SP|ST|ADM|LTC|HTC|THVD|ISL|TP)\d*4[89]\d|75176|65HVD[01]\d|THVD14/

interface Mode { re: RegExp; pin: RegExp; /** welcher Zustand ein Fehler ist */ bad: 'low' | 'high' | 'open'; hard?: boolean; /** gilt nur am I²C-Bus */ i2c?: boolean; say: string; todo: string; src: string }
const BME = les('Bosch BME280 (BST-BME280-DS001, Rev. 1.23)', 'Kap. 6.1 und 6.2'), LSM = les('ST LSM6DS3TR-C', 'Kap. 6 „Digital interfaces", vor Tab. 10: CS für I²C fest an Vdd_IO'), HVD = les('TI SN65HVD23x (SLOS346O)', 'Kap. 10.4.3 „Standby Mode (Listen Only Mode)": RS über 0,75 · VCC'), BQ = les('TI BQ2407x (SLUS810N)', 'Tab. „Pin Functions" und Tab. 7-2 „EN1/EN2 Settings"')
const DIR = `Funktionstabelle der RS-485-Treiber, z. B. ${les('TI THVD14xx (SLLSEY3E)', 'Tab. 1 und 2')}`
const MODES: Mode[] = [
  { re: /SN65HVD230/, pin: /^RS$/, bad: 'high', say: 'Der Treiber ist damit abgeschaltet: Der Baustein hört nur zu und sendet nie.', todo: 'RS an Masse legen, zum Abflachen der Flanken über 10 bis 100 kΩ.', src: HVD }, { re: /SN65HVD231/, pin: /^RS$/, bad: 'high', say: 'Der Baustein bleibt im Schlafzustand, sendet und empfängt nicht.', todo: 'RS an Masse legen.', src: les('TI SN65HVD23x (SLOS346O)', 'Kap. 10.4.5 „Sleep Mode of the HVD231"') },
  { re: /BME280/, pin: /^CSB$/, bad: 'low', hard: true, i2c: true, say: 'Damit schaltet der Sensor auf SPI um und antwortet am I²C-Bus nicht mehr.', todo: 'CSB an VDDIO legen.', src: BME }, { re: /BME280/, pin: /^CSB$/, bad: 'open', i2c: true, say: 'Für I²C verlangt das Datenblatt eine direkte Verbindung nach VDDIO; ein Störimpuls schaltet den Sensor sonst auf SPI um.', todo: 'CSB an VDDIO legen.', src: BME },
  { re: /BME280/, pin: /^SDO$/, bad: 'open', i2c: true, say: 'SDO bestimmt die Adresse und darf nicht offen bleiben: Der Sensor meldet sich mal unter 0x76, mal unter 0x77.', todo: 'SDO an Masse (0x76) oder VDDIO (0x77) legen.', src: BME },
  { re: /LSM6DS3/, pin: /^CS$/, bad: 'low', hard: true, i2c: true, say: 'Damit ist SPI gewählt und I²C abgeschaltet.', todo: 'CS an VDDIO legen.', src: LSM }, { re: /LSM6DS3/, pin: /^CS$/, bad: 'open', i2c: true, say: 'Für I²C muss CS fest auf High liegen.', todo: 'CS an VDDIO legen.', src: LSM },
  { re: /INA219/, pin: /^A[01]$/, bad: 'open', i2c: true, say: 'Die Adresse ist damit nicht festgelegt; das Datenblatt kennt nur GND, VS, SDA und SCL.', todo: 'Den Pin an Masse oder VS legen.', src: les('TI INA219', 'Tab. 1 „INA219 Address Pins and Slave Addresses"') },
  { re: /BQ2407\d/, pin: /^CE$/, bad: 'high', say: 'CE auf High schaltet das Laden ab.', todo: 'CE an Masse legen.', src: BQ },
  { re: /TPS6300[0-2]/, pin: /^EN$/, bad: 'low', hard: true, say: 'Der Regler bleibt abgeschaltet.', todo: 'EN an die Eingangsspannung legen.', src: les('TI TPS63000/1/2 (SLVS520C)', '„Pin Functions": EN 1 = ein, 0 = aus') },
  { re: /TPS6302[01]/, pin: /^EN$/, bad: 'low', hard: true, say: 'Der Regler bleibt abgeschaltet.', todo: 'EN an die Eingangsspannung legen.', src: gelesen('TI TPS63020/21 (SLVS916I)', '„Pin Functions": EN 1 = ein, 0 = aus, darf nicht offen bleiben', '2026-12-27') },
  { re: /74(AHCT|AHC|LVC|HCT|HC)1G125/, pin: /^(OE|1OE|~?OE)$|^1$/, bad: 'high', hard: true, say: 'Der Ausgang ist damit abgeschaltet (hochohmig), das Signal kommt nicht durch.', todo: 'OE an Masse legen.', src: les('TI SN74AHCT1G125', 'Tab. 7-1 „Function Table"') },
  { re: RS_CHIP, pin: /^DE$/, bad: 'low', say: 'Der Sender ist dauernd abgeschaltet, der Baustein empfängt nur.', todo: 'DE an einen Ausgang des Controllers legen.', src: DIR }, { re: RS_CHIP, pin: /^(N?RE|RE#|\/RE)$/, bad: 'high', say: 'Der Empfänger ist dauernd abgeschaltet.', todo: 'RE an DE oder an Masse legen.', src: DIR }
]
/** Ein- und Ausgang zugleich mit offenem Kollektor: braucht außen einen Pull-up */
const NEEDS_UP: { re: RegExp; pin: RegExp; say: string; todo: string; src: string }[] = [
  { re: /VNH5019/, pin: /^EN\/?DIAG_?[AB]$/, say: 'EN/DIAG ist Freigabe und Fehlermeldung in einem und braucht außen einen Widerstand nach Plus. Ohne ihn bleibt die Halbbrücke gesperrt, der Motor läuft nie.', todo: '3,3 kΩ von EN/DIAGA und EN/DIAGB an die Versorgung des Controllers setzen.', src: gelesen('ST VNH5019A-E (DocID15701 Rev. 11)', 'Bild 5: EN/DIAG mit 3,3 kΩ hochgezogen', '2026-12-25') }
]
/** Dauerstrom, den ein Portpin sicher liefert (A). Richtwert: Je nach Typ sind 12 bis 40 mA die äußerste Grenze */
const PIN_AMPS = 0.02
/** Last mit Spule nach Bezeichner und Bauform; Buchsen nur, wenn ihr Name den Motor nennt und kein Signalstecker ist */
const loadKind = (f: Footprint): 'Relais' | 'Motor' | 'Summer' | undefined => {
  const p = prefix(f), t = `${f.value} ${f.lib.split(':').pop()}`, pins = new Set(f.pads.filter(x => isPin(x)).map(x => x.num)).size
  if (/^(K|RL|RLY|REL|RELAY|RELAIS)$/.test(p) && pins > 1) return 'Relais'
  if (/^(BZ|BUZ|LS|SP|SPK)$/.test(p) && pins <= 4) return 'Summer'
  if (pins === 2 && (/^(M|MOT)$/.test(p) || /^(J|P|CN|X)$/.test(p) && /^(GLEICHSTROM|DC-?|VIBRATIONS)?-?MOTOR(?![A-ZÄÖÜ_])|^PUMPE\b/i.test(f.value)) && !/TREIBER|DRIVER/i.test(t)) return 'Motor'
  return undefined
}
const isMcu = (f: Footprint) => !!espChip(f) || !!mcuSpec(f) || isMcuName(f) || MCUS.some(m => m.re.test(nameOf(f)))
const nameOf = (f: Footprint) => `${f.value} ${f.props.LibRef ?? ''}`.toUpperCase()
const tableOf = (f: Footprint) => espChip(f) ? undefined : MCUS.find(m => m.re.test(nameOf(f)))

export function pinRules(x: ValueCtx): void {
  const { limits: c, add, open, isEsd } = x, { text, role, padOf, isR, isConn, isQ, at, resAt, reach, rail, low } = tools(c)
  const leaf = (n: number) => netLeaf(c.name(n)).toUpperCase(), label = (f: Footprint, p: Pad) => `${role(f, p)} (Pin ${p.num})`, mates = (n: number, f: Footprint) => reach(n, 1000).flatMap(m => c.on(m)).filter(q => q.f !== f)

  for (const f of c.parts) {
    const ready = readyIo(f, role); if (!isMcu(f) && !ready || !c.isIC(f) && c.pk(f).kind !== 'module' && !ready) continue
    const chip = espChip(f), m = tableOf(f), seen = new Set<string>(), P = f.pads.filter(p => isPin(p) && p.net && role(f, p) && !c.gnd(p.net) && rail(p.net) === undefined && !seen.has(p.num) && !!seen.add(p.num))
    const io = (p: Pad) => chip ? gpioOf(role(f, p), chip) : undefined, isIo = (p: Pad) => ready && BOARD_PIN.test(role(f, p)) || (chip ? typeof io(p) === 'number' : /^(P[A-K]_?\d|GPIO\d|GP\d|ADC\d)/.test(role(f, p)))

    // ---------------------------------------------------------------- Messsignal an einem Pin ohne ADC
    const adc = chip ? ADC[chip] : undefined, canAdc = (p: Pad): boolean | undefined => ready && BOARD_PIN.test(role(f, p)) ? /^A/.test(role(f, p)) || undefined : chip ? adc && adc.pins.includes(io(p) as number) : m && pinIs(role(f, p), m.adc)
    for (const p of P) {
      if (!isIo(p)) continue
      const near = reach(p.net, 1000), sensor = near.flatMap(at).find(q => /^(RV|VR|POT|TH|RT|NTC)$/.test(prefix(q))), l = leaf(p.net), named = ANALOG.test(l) && !CONTROL.test(l)
      // Hängt ein weiterer Baustein daran, kann es ein Schaltsignal sein (Komparator, digitaler Fühler)
      if (!named && !sensor || near.flatMap(at).some(q => q !== f && c.isIC(q) && !isEsd(q))) continue
      const ok = canAdc(p); if (ok) continue
      if (ok === undefined) { if (!ready || !BOARD_PIN.test(role(f, p))) open.push({ what: 'Analogeingang am Controller', why: 'Pins mit ADC für diesen Typ nicht hinterlegt', ref: f.ref }); continue }
      add('warn', 'pin-function', `${f.ref}: Messsignal ${c.name(p.net)} an ${label(f, p)}, der keinen ADC hat`, `${sensor && !named ? `${sensor.ref} liefert eine veränderliche Spannung. ` : ''}Der Pin liest nur High oder Low, ein Messwert ist so nicht möglich. Einen ADC hat ${f.value} an ${chip ? adc!.pins.map(k => `IO${k}`).slice(0, 12).join(', ') : m!.adcText}${chip && ESP_RULES[chip].adc2.length ? `; ADC2 (${ESP_RULES[chip].adc2.map(k => `IO${k}`).slice(0, 12).join(', ')}) fällt bei eingeschaltetem WLAN aus` : ''}. Signal auf einen dieser Pins legen.`, chip ? ADC_SRC : m!.src, [f.ref], p.at)
    }

    // ---------------------------------------------------------------- CAN, USART, I²C, SPI
    const crossed = (q: Footprint) => /CAN\d?_?RXD?$/.test(leaf(padOf(q, /^(D|TXD?)$/)?.net ?? 0)) && /CAN\d?_?TXD?$/.test(leaf(padOf(q, /^(R|RXD?)$/)?.net ?? 0))
    /** Aufgabe des Pins: aus dem Anschluss des Bausteins gegenüber, sonst aus dem Netznamen */
    const duty = (p: Pad): string | undefined => {
      for (const q of mates(p.net, f)) {
        const r = role(q.f, q.pad), t = text(q.f)
        // Widersprechen Netznamen und Anschlüsse am Treiber einander, ist er falsch angeschlossen (unten): Am Controller zählt der Name
        if (CAN_CHIP.test(t) && padOf(q.f, /^CAN_?H$/) && !crossed(q.f)) { if (/^(D|TXD?|DI)$/.test(r)) return 'CAN_TX'; if (/^(R|RXD?|RO)$/.test(r)) return 'CAN_RX' }
        else if (RS_CHIP.test(t)) { if (/^(DI?|TXD?)$/.test(r)) return 'UART_TX'; if (/^(RO?|RXD?)$/.test(r)) return 'UART_RX' }
      }
      const l = leaf(p.net), k = /(^|_)(SDA|SCL)\d*$/.exec(l)?.[2] ?? /(^|_)(SCK|MISO|MOSI)\d*$/.exec(l)?.[2]; if (k) return k
      return /CAN\d?_?TXD?$/.test(l) ? 'CAN_TX' : /CAN\d?_?RXD?$/.test(l) ? 'CAN_RX' : undefined
    }
    if (m) {
      const duties = P.filter(isIo).map(p => ({ p, d: duty(p) })).filter((q): q is { p: Pad; d: string } => !!q.d)
      if (m.none?.includes('CAN') && duties.some(q => /^CAN/.test(q.d))) { const q = duties.find(z => /^CAN/.test(z.d))!; add('error', 'pin-function', `${f.ref} (${f.value}): kein CAN-Controller im Chip`, `${c.name(q.p.net)} führt zu einem CAN-Treiber. ${m.name} kann CAN nur über einen eigenen Baustein wie den MCP2515.`, m.src, [f.ref], q.p.at) }
      for (const b of m.bus) {
        // Zwei Busse derselben Art lassen sich ohne Namen nicht auseinanderhalten
        const mine = b.sig.map(s => duties.filter(q => q.d === s)); if (mine.some(l => new Set(l.map(q => q.p.net)).size > 1)) { if (mine.flat().some(q => !b.sets.some(s => pinIs(role(f, q.p), new RegExp(`^${s[b.sig.indexOf(q.d)]}$`))))) open.push({ what: `${b.what}-Pins am Controller`, why: 'mehrere Busse, Zuordnung nicht eindeutig', ref: f.ref }); continue }
        const used = mine.flatMap((l, i) => l.slice(0, 1).map(q => ({ ...q, i }))); if (!used.length) continue
        const fits = (s: string[], q: typeof used[number]) => pinIs(role(f, q.p), new RegExp(`^${s[q.i]}$`)); if (b.sets.some(s => used.every(q => fits(s, q)))) continue
        const swap = b.sets.find(s => used.length > 1 && used.every(q => s.some((k, i) => i !== q.i && pinIs(role(f, q.p), new RegExp(`^${k}$`))))), alt = b.sets.slice(0, 3).map(s => used.map(q => `${b.sig[q.i]} an ${s[q.i]}`).join(', ')).join(' oder ')
        add(b.hard ? 'error' : 'warn', 'pin-function', `${f.ref}: ${used.map(q => `${c.name(q.p.net)} an ${label(f, q.p)}`).join(', ')} – ${swap ? `${b.what}-Leitungen vertauscht` : `dort gibt es kein ${b.what}`}`, `${b.what} liegt beim ${m.name} fest: ${alt}. ${b.hard ? 'An anderen Pins funktioniert die Schnittstelle nicht, auch die Software kann das nicht ändern.' : 'An anderen Pins muss die Software die Schnittstelle nachbilden, das ist langsam und bei USART kaum brauchbar. Ist das so gewollt, den Punkt mit Begründung freigeben.'}`, b.src, [f.ref], used[0].p.at)
      }
    }

    // ---------------------------------------------------------------- Pull-up an zu hoher Spannung hinter einem Serienwiderstand
    const spec = mcuSpec(f), inner = coreNets(c.board, f), sup = Math.min(...f.pads.filter(p => p.net && !inner.has(p.net) && /^(VDD|3V3|VCC|IOVDD|VDD3P3)/.test(role(f, p))).map(p => rail(p.net) ?? Infinity)), vdd = ready ? ready.v : Number.isFinite(sup) ? sup : undefined
    // Fertigmodul: Die Beschaltung sitzt auf dem Modul, die Grenze an seinen Pins gilt trotzdem
    if (ready) for (const p of f.pads.filter(q => isPin(q) && q.net && !c.gnd(q.net) && isIo(q))) {
      const v = c.v(p.net), max = ready.v + (ready.adc !== undefined && ready.adcPin!.test(role(f, p)) ? ready.adc : ready.over); if (v === undefined || c.volts.get(p.net)!.sources.some(s => s.doubt)) continue
      const parts = resAt(p.net).map(r => r.f.ref), how = `${c.name(p.net)} führt ${show(v, 'V')} (${c.volts.get(p.net)!.how})`
      if (v <= max + 0.01 && v > ready.v + (ready.adc ?? 0) && ready.unsure?.test(role(f, p))) { open.push({ what: `Spannung an ${f.ref} ${label(f, p)}`, why: `${show(v, 'V')} liegen an; ob der Pin mehr als ${show(ready.v, 'V')} verträgt, im Datenblatt nachsehen`, ref: f.ref }); continue }
      if (v > max + 0.01) add('error', 'pin-voltage', `${f.ref}: ${show(v, 'V')} an ${label(f, p)}, erlaubt sind höchstens ${show(max, 'V')}`, `${how}, die Pins des Moduls arbeiten mit ${show(ready.v, 'V')} und vertragen höchstens ${show(max, 'V')}. Spannungsteiler anpassen oder Pegelwandler vorsehen.`, ready.src, [f.ref, ...parts], p.at)
      else if (v > ready.v * 1.03 && canAdc(p) && c.volts.get(p.net)!.sources.every(s => s.kind === 'teiler')) add('warn', 'pin-voltage', `${f.ref}: ${show(v, 'V')} an ${label(f, p)}, der Messbereich endet bei ${show(ready.v, 'V')}`, `${how}. Darüber zeigt der Eingang nur noch den Endwert, und die Schutzdiode des Pins beginnt zu leiten. Den Teiler so wählen, dass bei der höchsten Eingangsspannung höchstens ${show(ready.v * 0.95, 'V')} anliegen.`, ready.src, [f.ref, ...parts], p.at)
    }
    for (const p of P) {
      if (!isIo(p) || vdd === undefined || c.v(p.net) !== undefined) continue
      const r = pulledTo(c, p.net, vdd); if (!r || r.direct && !ready) continue
      const over = spec?.io?.over ?? ready?.over ?? 0.3, max = vdd + over; if (r.v <= max + 0.05 || spec?.io?.ft && r.v <= 5.5) continue
      const hold = reach(p.net, 1000).flatMap(at).find(q => /^(D|CR)$/.test(prefix(q)) && c.nets(q).some(n => rail(n) === vdd))
      add('warn', 'pin-voltage', `${r.up.ref}: Pull-up ${show(ohmOf(r.up)!, 'Ω')} an ${c.name(r.rail)} (${show(c.v(r.rail)!, 'V')}) führt zu ${label(f, p)} von ${f.ref}, erlaubt sind ${show(max, 'V')}`, `Ohne Gegenlast steht an ${c.name(p.net)} rechnerisch ${show(r.v, 'V')} über ${r.path.map(q => q.ref).join(' und ')}. ${hold ? `${hold.ref} leitet den Strom in die Versorgung ab und schützt den Pin, aber ein Messwert am Anschlag ist unbrauchbar, und mit der Leitung schwankt auch die Versorgung.` : 'Der Strom fließt über die Schutzdiode des Pins; auf Dauer nimmt der Controller Schaden.'} Den Pull-up an die Versorgung des Controllers (${show(vdd, 'V')}) legen.`, `Eingangsspannung höchstens Versorgung + ${show(over, 'V')} (${spec?.io ? `${spec.io.src.doc}, ${spec.io.src.where}, nachgelesen ${spec.io.src.checked}` : 'Datenblatt des Controllers, „Absolute Maximum Ratings"'}); Spannung aus dem Widerstandsnetz`, [r.up.ref, f.ref, ...r.path.map(q => q.ref)], r.up.at)
    }

    // ---------------------------------------------------------------- Relais, Motor oder Summer ohne Treiber
    const told = new Set<Footprint>()
    for (const p of P) {
      if (!isIo(p)) continue
      // direkt am Pin oder hinter genau einem Widerstand; der begrenzt den Strom und zählt mit
      for (const { n, rs } of [{ n: p.net, rs: 0 }, ...resAt(p.net).filter(r => r.ohm !== undefined && !c.gnd(r.to) && rail(r.to) === undefined).map(r => ({ n: r.to, rs: r.ohm! }))]) for (const q of at(n)) {
        const kind = loadKind(q), far = c.nets(q).filter(k => k !== n); if (!kind || told.has(q) || isSolidState(q) || !far.length) continue
        // Schaltet ein Transistor oder Treiber die Last, liest der Pin nur einen Kontakt oder eine Rückmeldung
        if ([n, ...far].some(k => !c.gnd(k) && rail(k) === undefined && at(k).some(o => o !== q && o !== f && (isQ(o) || c.isIC(o) && !isEsd(o) && !isMcu(o))))) continue
        // Relais: Die Spule muss am anderen Ende fest an Masse oder Plus liegen, sonst kann es ein Kontakt sein
        const fixed = far.some(k => c.gnd(k) || rail(k) !== undefined || at(k).includes(f)); if (!fixed) { open.push({ what: `${kind} am Controller-Pin`, why: 'nicht zu erkennen, ob der Pin die Last treibt oder nur einen Kontakt liest', ref: q.ref }); continue }
        const u = vdd ?? 3.3, r = kind === 'Relais' ? relayModel(`${q.value} ${q.lib.split(':').pop()}`)?.r : /(?<![\d.,])(\d+(?:[.,]\d+)?)\s*(?:Ω|OHM|R(?![A-Z]))/i.exec(q.value)?.[1].replace(',', '.'), ma = /(?<![\d.,])(\d+(?:[.,]\d+)?)\s*mA(?![A-Z])/i.exec(q.value)?.[1].replace(',', '.'), i = r ? u / (+r + rs) : ma ? Math.min(+ma / 1000, rs ? u / rs : Infinity) : undefined
        // Ein Piezo ist für den Pin nur ein kleiner Kondensator
        if (kind === 'Summer' && (/PIEZO/i.test(`${q.value} ${q.lib}`) || i !== undefined && i <= PIN_AMPS || rs && u / rs <= PIN_AMPS)) continue
        told.add(q)
        const hard = kind !== 'Summer' || i !== undefined, coil = kind === 'Summer' ? 'Magnetsummer und Lautsprecher haben eine Spule mit wenigen Ohm' : 'Eine Spule erzeugt beim Abschalten eine Spannungsspitze, die den Pin zerstört'
        add(hard ? 'error' : 'warn', 'pin-load', `${q.ref} (${q.value || kind}): ${kind} direkt am Controller-Pin ${label(f, p)} von ${f.ref}`, `${i !== undefined ? `Rechnerisch fließen ${show(i, 'A')} (${r ? `${show(u, 'V')} an ${show(+r + rs, 'Ω')}` : 'laut Wert'}), ein Pin liefert auf Dauer höchstens etwa ${show(PIN_AMPS, 'A')}.` : `Ein Pin liefert auf Dauer höchstens etwa ${show(PIN_AMPS, 'A')}, ${kind === 'Motor' ? 'ein Motor braucht beim Anlaufen ein Vielfaches' : 'der Strom der Last ist nicht bekannt'}.`} ${coil}. ${kind === 'Summer' && !hard ? 'Ist es ein Piezo-Summer ohne Spule, den Punkt mit Begründung freigeben, sonst einen' : 'Einen'} Transistor oder Treiberbaustein dazwischensetzen${kind === 'Summer' ? '' : ', mit Freilaufdiode parallel zur Spule'}.`, `${show(PIN_AMPS, 'A')} je Pin sind ein Richtwert; genau steht der Wert unter „Absolute Maximum Ratings" im Datenblatt des Controllers${r && kind === 'Relais' ? `; Spulenwiderstand: ${relayModel(`${q.value} ${q.lib.split(':').pop()}`)!.par.R.src}` : ''}`, [q.ref, f.ref], q.at)
      }
    }

    // ---------------------------------------------------------------- Last am Pin für Startmeldungen
    if (chip) for (const p of P) {
      if (io(p) !== ESP_RULES[chip].uart[0]) continue
      const sw = reach(p.net, 10e3).flatMap(at).filter(q => isQ(q) || /^(K|RL|RLY)$/.test(prefix(q)) || c.isIC(q) && /ULN|DRV8|MCP14|TC44/.test(text(q))).find(q => !isQ(q) || c.nets(q).some(n => n !== p.net && !low(n) && reach(n, 1).flatMap(at).some(o => isConn(o) || /^(K|RL|M)$/.test(prefix(o)))) && (!isFet(c, q) || reach(p.net, 10e3).includes(fetNets(c, q).g ?? -1)))
      if (sw) add('warn', 'boot-pulse', `${f.ref}: ${c.name(p.net)} schaltet ${sw.ref} am Pin ${label(f, p)}, der beim Start Meldungen sendet`, `Der ${ESP_RULES[chip].name} gibt nach jedem Einschalten und Reset seine Startmeldungen über TXD aus (GPIO${ESP_RULES[chip].uart[0]}), bevor das eigene Programm läuft. Relais, Ventil oder Motor an ${sw.ref} schalten dabei kurz hin und her. Einen anderen freien Pin nehmen oder die Meldungen per eFuse abschalten und den Punkt freigeben.`, `Espressif-Datenblatt des ${ESP_RULES[chip].name}, Kap. 3 „Boot Configurations": Startmeldungen des ROM über UART0, ab Werk eingeschaltet${/^esp32(c3|s3)?$/.test(chip) ? ' (nachgelesen 2026-12-26)' : chip === 'esp32c6' ? ' (v1.6, Kap. 3.3, nachgelesen 2026-12-30)' : ` (${NOT_READ})`}`, [f.ref, sw.ref], p.at)
    }
  }

  // ---------------------------------------------------------------- Netzname gegen Anschluss am CAN-Treiber
  for (const f of c.parts) {
    if (!CAN_CHIP.test(text(f)) || !padOf(f, /^CAN_?H$/)) continue
    const d = padOf(f, /^(D|TXD?)$/), r = padOf(f, /^(R|RXD?)$/); if (!d?.net || !r?.net) continue
    // Controller, dessen CAN-Pins feststehen und zu den Netznamen passen
    const host = c.parts.find(q => MCUS.find(m => m.re.test(text(q)))?.bus.some(b => b.what === 'CAN' && b.sets.some(s => at(r.net).includes(q) && at(d.net).includes(q) && q.pads.some(p => p.net === r.net && pinIs(role(q, p), new RegExp(`^${s[0]}$`))) && q.pads.some(p => p.net === d.net && pinIs(role(q, p), new RegExp(`^${s[1]}$`))))))
    if (/CAN\d?_?RXD?$/.test(leaf(d.net)) && /CAN\d?_?TXD?$/.test(leaf(r.net))) add(host ? 'error' : 'warn', 'pin-function', `${f.ref} (${f.value}): ${c.name(d.net)} und ${c.name(r.net)} am CAN-Treiber vertauscht`, `${label(f, d)} ist der Sendeeingang und liegt an ${c.name(d.net)}, ${label(f, r)} ist der Empfangsausgang und liegt an ${c.name(r.net)}. Eine Firmware, die sich nach den Netznamen richtet, treibt gegen den Ausgang des Treibers. ${host ? `Am Controller ${host.ref} stimmt die Belegung mit den Netznamen überein, der Fehler liegt also hier. Die beiden Netze an ${f.ref} tauschen; stimmt` : 'Netze tauschen; stimmt'} nur die Benennung nicht, den Punkt mit Begründung freigeben.`, les('TI SN65HVD23x (SLOS346O)', 'Kap. 11.2: D ist mit TXD des Controllers verbunden, R mit RXD'), [f.ref], d.at)
  }

  // ---------------------------------------------------------------- Betriebsart-Pins
  for (const f of c.parts) for (const k of MODES) {
    if (!k.re.test(text(f))) continue
    if (k.i2c && !f.pads.some(p => p.net && /(^|_)SDA\d*$/.test(leaf(p.net)) || p.net && role(f, p) === 'SDA' && c.on(p.net).length > 1)) continue
    const vcc = Math.max(0, ...c.nets(f).map(n => rail(n) ?? 0)); if (!vcc) continue
    for (const p of f.pads.filter(q => isPin(q) && (k.pin.test(role(f, q)) || !role(f, q) && k.pin.test(q.num))).filter((q, i, l) => l.findIndex(o => o.num === q.num) === i)) {
      const lone = !p.net || c.on(p.net).every(q => q.f === f && q.pad.num === p.num), s = lone ? undefined : levelAtReset(c, p.net, f, vcc)
      if (!(k.bad === 'open' ? lone : s?.kind === k.bad)) continue
      // Ein Pull legt nur den Ruhepegel fest: Steuert ein Controller, ein Transistor, ein Taster oder ein Stecker den Pin, ist nichts verkehrt
      if (!lone && !s!.direct && reach(p.net, 1000).flatMap(at).some(q => q !== f && !isR(q) && !/^(C|TP|D)$/.test(prefix(q)))) continue
      add(k.hard ? 'error' : 'warn', 'mode-pin', `${f.ref} (${f.value}): ${label(f, p)} ${lone ? 'ist offen' : `liegt an ${c.name(p.net)}${s!.volts !== undefined && s!.volts > 0 ? ` (${show(s!.volts, 'V')})` : ''}`}`, `${k.say} ${k.todo}${k.hard ? '' : ' Ist es so gewollt, den Punkt mit Begründung freigeben.'}`, k.src, [f.ref, ...(s?.refs ?? [])], p.at)
    }
  }
  // Freigabe, die der Baustein selbst nach Masse ziehen kann: Ohne Pull-up bleibt sie Low
  for (const f of c.parts) for (const k of NEEDS_UP) {
    if (!k.re.test(text(f))) continue
    const vcc = Math.max(0, ...c.nets(f).map(n => rail(n) ?? 0)), bare = f.pads.filter(q => isPin(q) && k.pin.test(role(f, q)) && !(q.net && (rail(q.net) !== undefined || reach(q.net, 1000).some(n => resAt(n).some(r => rail(r.to) !== undefined))))); if (!vcc || !bare.length) continue
    const mcu = bare.every(p => p.net && at(p.net).some(q => q !== f && isMcu(q)))
    add(mcu ? 'warn' : 'error', 'mode-pin', `${f.ref} (${f.value}): ${[...new Set(bare.map(p => role(f, p)))].join(' und ')} ohne Pull-up`, `${k.say} ${mcu ? 'Der Pull-up im Controller ist schwach und beim Start aus; nur mit ihm läuft die Brücke unsicher. ' : ''}${k.todo}`, k.src, [f.ref], bare[0].at)
  }
  // Beide Freigaben am Lader auf High: Er trennt den Eingang
  for (const f of c.parts) {
    if (!/BQ2407\d/.test(text(f))) continue
    const e = [/^EN1$/, /^EN2$/].map(re => padOf(f, re)); if (e.every(p => p?.net && levelAtReset(c, p.net, f, Math.max(0, ...c.nets(f).map(n => rail(n) ?? 0))).kind === 'high')) add('warn', 'mode-pin', `${f.ref} (${f.value}): EN1 und EN2 liegen beide auf High`, 'Damit ist der Lader im USB-Ruhezustand: Er nimmt keinen Strom aus dem Eingang und lädt nicht. Für 500 mA gehört EN1 auf High und EN2 auf Masse.', BQ, [f.ref], e[0]!.at)
  }

  /** Spannung, auf die Widerstände einen sonst offenen Pin ziehen; direct = der Pull-up sitzt am Pin selbst (Regel pull-level) */
  function pulledTo(l: LimitCtx, start: number, vdd: number): { v: number; up: Footprint; rail: number; path: Footprint[]; direct: boolean } | undefined {
    const nodes = [start], res: { f: Footprint; a: number; b: number; ohm: number }[] = [], done = new Set<Footprint>(), via = new Map<number, Footprint[]>([[start, []]]); let up: { f: Footprint; rail: number; at: number } | undefined
    for (const n of nodes) for (const f of at(n)) {
      if (isR(f)) {
        if (done.has(f)) continue; done.add(f)
        const to = l.far(f, n)[0], ohm = ohmOf(f); if (!ohm) return undefined
        res.push({ f, a: n, b: to, ohm })
        const v = l.gnd(to) ? 0 : rail(to)
        if (v !== undefined) { if (v > vdd + 0.3 && (!up || v > l.v(up.rail)!)) up = { f, rail: to, at: n } }
        else if (!nodes.includes(to)) { if (nodes.length > 6) return undefined; nodes.push(to); via.set(to, [...via.get(n)!, f]) }
      } else if (/^(TH|RT|NTC|RV|VR|POT)$/.test(prefix(f))) return undefined
      // Ein Baustein oder Transistor am Netz bestimmt den Pegel selbst, eine Z-Diode begrenzt ihn
      else if (n !== start && (l.isIC(f) && !isEsd(f) || isQ(f)) || /^(D|ZD|DZ)$/.test(prefix(f)) && l.nets(f).some(l.gnd) && (zenerVolts(f) ?? 99) <= vdd + 0.3) return undefined
    }
    if (!up) return undefined
    // Knotengleichungen direkt gelöst: Wiederholtes Mitteln kommt bei 10 Ω hinter 1 MΩ nicht zum Ziel. Jeder Knoten hängt über Widerstände an der Schiene
    const N = nodes.length, M = nodes.map(() => new Array<number>(N + 1).fill(0))
    for (const r of res) for (const [x, y] of [[r.a, r.b], [r.b, r.a]]) { const i = nodes.indexOf(x), j = nodes.indexOf(y), g = 1 / r.ohm; if (i < 0) continue; M[i][i] += g; if (j >= 0) M[i][j] -= g; else M[i][N] += g * (l.gnd(y) ? 0 : rail(y)!) }
    for (let i = N - 1; i > 0; i--) for (let k = 0; k < i; k++) { const q = M[k][i] / M[i][i]; if (q) for (let j = 0; j <= N; j++) M[k][j] -= q * M[i][j] }
    return { v: M[0][N] / M[0][0], up: up.f, rail: up.rail, path: via.get(up.at)!, direct: up.at === start }
  }
}

/** Was an den Pins der Controller nicht geprüft ist, für not_checked in release_check */
export function pinsNotChecked(board: Board): string[] {
  const c = limitCtx(board), out: string[] = []
  for (const f of c.parts) {
    if (!isMcu(f) || !c.isIC(f) && c.pk(f).kind !== 'module') continue
    const chip = espChip(f), m = tableOf(f), who = `${f.ref} (${f.value})`
    if (!c.roles(f).size) out.push(`Pinfunktionen an ${who}: Pinnamen fehlen`)
    else if (chip) out.push(`Pinfunktionen an ${who}: ${ADC[chip] ? '' : 'Pins mit ADC, '}Zeitgeber, PWM, Touch und SPI-Geschwindigkeit an den gewählten Pins`)
    else if (m) out.push(`Pinfunktionen an ${who}: Zeitgeber, PWM und Interrupts an den gewählten Pins${m.bus.length ? '' : '; CAN, UART, I²C und SPI'}`)
    else out.push(`Pinfunktionen an ${who}: ADC, CAN, UART, I²C, SPI und Zeitgeber, für diesen Typ nicht hinterlegt`)
  }
  return out
}

export const PIN_INFO: Record<string, [checked: string, limit: string]> = {
  'pin-function': ['Funktion der Controller-Pins: ADC, CAN, USART, I²C, SPI', 'Pin hat die Funktion laut Datenblatt'], 'pin-voltage': ['Spannung an Controller-Pins über Pull-up und Serienwiderstand', 'Versorgung + 0,3 V bzw. Wert des Typs'],
  'pin-load': ['Relais, Motoren und Summer an Controller-Pins', 'nur über Transistor oder Treiber, höchstens 20 mA je Pin (Richtwert)'], 'boot-pulse': ['Lasten am Pin für Startmeldungen', 'kein Relais, Motor oder Ventil am TXD-Pin'], 'mode-pin': ['Pins für Betriebsart und Adresse an Bausteinen', 'Pegel laut Datenblatt']
}
