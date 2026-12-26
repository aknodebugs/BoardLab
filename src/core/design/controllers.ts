// Katalog der Mikrocontroller, die ein Auftrag nennen kann. available = es gibt einen geprüften Baustein dafür (block);
// alles andere wird erkannt und ehrlich als „fehlt im Baukasten" gemeldet, statt still einen anderen Controller zu bauen.
// Ein neuer Controller braucht: Eintrag hier (available: true, block), den Baustein in blocks.ts und die Pinvergabe in plan.ts.
// Zu jedem baubaren Controller gehören seine Pinregeln (spec): frei vergebbare Pins mit Fähigkeiten, fest belegte Pins
// (Startart, Flash, USB, Programmieren), Versorgung und Programmierweg – aus dem Datenblatt, Quelle je Eintrag.
// Bewusst ohne Importe – requirements.ts, plan.ts, Werkzeuge und Prompts lesen alle dieselbe Liste.

export interface Controller {
  /** Kennung in Requirements.mcu */
  id: string
  /** kurzer Name für Fragen und Meldungen („ESP32-S3") */
  short: string
  /** voller Name bzw. Bauform („ESP32-S3-WROOM-1") */
  name: string
  /** es gibt einen geprüften Baustein – nur dann baut der Entwurf diesen Controller */
  available: boolean
  /** Kennung des Bausteins in blocks.ts (nur bei available) */
  block?: string
  /** Funk an Bord, als Text für den Nutzer ('' = keiner); nur eingetragen, wo es für die ganze Familie feststeht */
  radio?: string
  /** USB am Baustein selbst (Programmieren ohne Wandler); nur eingetragen, wo es für die ganze Familie feststeht */
  usb?: boolean
  /** Muster (klein geschrieben), an denen der Auftragstext den Controller erkennt */
  re: string
  /** Pinregeln, Versorgung und Programmierweg – nur bei available (Quelle je Controller in spec.source) */
  spec?: ControllerSpec
}

/**
 * Fähigkeit eines frei vergebbaren Pins: out/in = digitaler Aus-/Eingang, pu = interner Pull-up, pwm = PWM-Ausgang,
 * adc = Analogeingang (bei WLAN nutzbar), sda/scl = I²C, tx/rx = freie serielle Schnittstelle, cnt = Zähleingang in Hardware,
 * cantx/canrx = Pins des CAN-Controllers, wo sie fest liegen.
 */
export type PinCap = 'out' | 'in' | 'pu' | 'pwm' | 'adc' | 'sda' | 'scl' | 'tx' | 'rx' | 'cnt' | 'cantx' | 'canrx'
export interface FreePin { pin: string; caps: PinCap[]; note?: string
  /** Pegel vom Einschalten bis zum Start der Firmware, wenn er nicht hochohmig oder Low ist: high = interner Pull-up oder High, pulse = kurzer High-Impuls.
   *  Schaltausgänge (Lasten, Motoren, Senderichtung) bekommen solche Pins zuletzt. */
  boot?: 'high' | 'pulse' }
/** Pin, den der Entwurf nie frei vergibt: Startart (strap), Flash, USB, Programmieren, Takt, Reset. */
export interface FixedPin { pin: string; role: 'strap' | 'flash' | 'usb' | 'prog' | 'clock' | 'reset' | 'analog'; note: string }
export interface ControllerSpec {
  /** Symbol und Footprint der Bibliothek – die Pinnamen unten sind die des Symbols (tests/controllers.ts gleicht sie ab) */
  symbol: string
  footprint: string
  /** rail = läuft an der 3,3-V-Schiene der Platine; module = Steckmodul mit eigenem Regler, speist +3V3 selbst und braucht VSYS */
  supply: 'rail' | 'module'
  /** kleinste Betriebsspannung am Versorgungspin (V) */
  vMin: number
  /**
   * Strom an 3,3 V in A. iPeak: Spitze für Leitungen und Reglerwahl. ESP32-Familie 0,5 A: Espressif verlangt eine Quelle ab 0,5 A (Modulblatt ESP32-S3-WROOM-1,
   * „Recommended Operating Conditions"); gemessen nennt Espressif beim Senden bis 335 mA (ESP32-C3 v2.5, Tab. 5-7) und 340 mA (ESP32-S3 v2.2, Tab. 5-7).
   * iAvg: Mittel mit WLAN, geschätzt – das Blatt nennt keines. Empfangen kostet 84–91 mA, Modem-Sleep 13–28 mA (C3), dazu seltenes Senden.
   */
  iPeak: number
  iAvg: number
  /** frei vergebbare Pins in Vergabereihenfolge */
  free: FreePin[]
  /** fest belegte Pins mit Begründung – nie in der GPIO-Vergabe */
  fixed: FixedPin[]
  /** davon: Pins, die der Baustein nicht beschaltet und die offen bleiben */
  open: string[]
  /** Analogeingang: höchste messbare Spannung am Pin (V) und ein Satz dazu */
  adc: { vMax: number; text: string }
  /** usb = USB im Chip, uart = serieller Bootloader (Wandler oder Stiftleiste), module = USB-Buchse auf dem Modul, isp = ISP-Stecker, swd = SWD-Stiftleiste */
  prog: 'usb' | 'uart' | 'module' | 'isp' | 'swd'
  /** Pinnamen D+ / D− bei prog 'usb' */
  usbPins?: [string, string]
  /** CAN-Controller im Chip (es fehlt nur der Transceiver) */
  can: boolean
  /** Text zum Zähleingang (Frequenzmessung): was der Controller dort kann */
  count: string
  /** Hinweis zur PWM (Software-PWM, Kanalzahl) – '' wenn nichts zu sagen ist */
  pwm: string
  /** Texte der Entscheidung „Mikrocontroller" */
  choice: string
  why: string
  risks: string[]
  /** Datenblatt, aus dem die Pinregeln stammen */
  source: string
}

/** Kein Mikrocontroller auf der Platine. */
export const MCU_NONE = 'none'
/** Vorgabe, wenn der Auftrag nur allgemein von „Mikrocontroller", „ESP32", „Steuerung" oder WLAN spricht. */
export const DEFAULT_MCU = 'esp32s3'

const ALL: PinCap[] = ['out', 'in', 'pu', 'pwm', 'sda', 'scl', 'tx', 'rx', 'cnt']
const pins = (names: string[], caps: PinCap[], note?: string): FreePin[] => names.map(pin => ({ pin, caps, ...(note ? { note } : {}) }))
const io = (n: number[]) => n.map(k => 'IO' + k)

// ESP32-S3-WROOM-1: Vergabe wie bisher – ohne Strapping-Pins (IO0/3/45/46), ohne USB (IO19/20), ohne IO35–37 (Octal-PSRAM).
// ADC1 = IO1–IO10 (ADC2 ist bei WLAN belegt).
const S3_FREE = [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 21, 38, 39, 40, 41, 42, 1, 2]
const SPEC_ESP32S3: ControllerSpec = {
  symbol: 'RF_Module:ESP32-S3-WROOM-1', footprint: 'RF_Module:ESP32-S3-WROOM-1', supply: 'rail', vMin: 3.0, iPeak: 0.5, iAvg: 0.15,
  free: S3_FREE.map(n => ({ pin: 'IO' + n, caps: n >= 1 && n <= 10 ? [...ALL, 'adc'] : ALL,
    // ESP32-S3 Series Datasheet v2.2, Tab. 2-2 „Power-Up Glitches": nur IO18 gibt beim Einschalten rund 60 µs High aus, die übrigen Low
    ...(n === 18 ? { boot: 'pulse' as const } : {}) })),
  fixed: [
    { pin: 'IO0', role: 'strap', note: 'Startart: Low beim Reset = Download; BOOT-Taster und 10 kΩ nach 3,3 V' },
    { pin: 'IO3', role: 'strap', note: 'wählt die JTAG-Quelle' }, { pin: 'IO45', role: 'strap', note: 'Flash-Spannung (VDD_SPI)' }, { pin: 'IO46', role: 'strap', note: 'Startart/ROM-Meldungen' },
    { pin: 'USB_D-', role: 'usb', note: 'IO19, USB-Serial/JTAG' }, { pin: 'USB_D+', role: 'usb', note: 'IO20, USB-Serial/JTAG' },
    { pin: 'IO35', role: 'flash', note: 'bei Octal-PSRAM belegt' }, { pin: 'IO36', role: 'flash', note: 'bei Octal-PSRAM belegt' }, { pin: 'IO37', role: 'flash', note: 'bei Octal-PSRAM belegt' },
    { pin: 'IO47', role: 'flash', note: 'bei Modulen mit 1,8-V-Flash auf 1,8-V-Pegel' }, { pin: 'IO48', role: 'flash', note: 'bei Modulen mit 1,8-V-Flash auf 1,8-V-Pegel' },
    { pin: 'TXD0', role: 'prog', note: 'UART0, Startmeldungen' }, { pin: 'RXD0', role: 'prog', note: 'UART0' }, { pin: 'EN', role: 'reset', note: '10 kΩ / 1 µF und RESET-Taster' }
  ],
  open: ['IO3', 'IO35', 'IO36', 'IO37', 'IO45', 'IO46', 'IO47', 'IO48', 'RXD0', 'TXD0'],
  adc: { vMax: 3.1, text: 'ADC1 (IO1–IO10), mit 12 dB Dämpfung bis rund 3,1 V' },
  prog: 'usb', usbPins: ['USB_D+', 'USB_D-'], can: true,
  count: 'Impulszähler PCNT in Hardware, sicher zählbar bis rund 20 MHz', pwm: '',
  choice: 'ESP32-S3-WROOM-1-N8 (8 MB Flash, ohne PSRAM) mit Reset-Glied, BOOT- und RESET-Taster, USB direkt am Modul',
  why: 'WLAN und Bluetooth LE, zwei Kerne mit 240 MHz und USB-Serial/JTAG eingebaut. Als zertifiziertes Modul (CE/FCC) bringt es Antenne, Quarz und Flash mit – die HF-Auslegung entfällt.',
  risks: ['Die Antenne gehört an die Platinenkante; darunter auf allen Lagen kein Kupfer.', 'Sendespitzen bis 0,5 A: 10 µF und 100 nF dicht am 3V3-Pin.', 'IO0, IO3, IO45 und IO46 legen die Startart fest – sie bleiben frei.', 'Bestückt ist die Variante N8 für −40 bis 85 °C. Braucht die Firmware PSRAM (Kamera, großes Display): N8R2 (C2913204) passt ohne Änderung; die Varianten mit R8 sind nur bis 65 °C zugelassen und belegen IO35–IO37.'],
  source: 'Espressif ESP32-S3-WROOM-1 Datenblatt (Pin Definitions, Strapping Pins, Peripheral Schematics)'
}

// ESP32-WROOM-32E: IO34/IO35/SENSOR_VP/SENSOR_VN sind reine Eingänge ohne Pull-up (zuerst in der Liste – Eingänge und
// Analogsignale nehmen sie zuerst, Ausgänge überspringen sie). ADC1 = IO32–IO39; ADC2 ist bei WLAN belegt.
const E32_IN: PinCap[] = ['in', 'adc', 'cnt']
const SPEC_ESP32: ControllerSpec = {
  symbol: 'RF_Module:ESP32-WROOM-32E', footprint: 'RF_Module:ESP32-WROOM-32E', supply: 'rail', vMin: 3.0, iPeak: 0.5, iAvg: 0.15,
  free: [
    ...pins(['IO34', 'IO35', 'SENSOR_VP', 'SENSOR_VN'], E32_IN, 'nur Eingang, kein interner Pull-up'),
    ...pins(io([16, 17, 18, 19, 21, 22, 23, 25, 26, 27, 4, 13]), ALL),
    // MTMS: interner Pull-up nach dem Reset (ESP32 Datenblatt, Anhang IO_MUX)
    ...pins(io([14]), ALL).map((p): FreePin => ({ ...p, boot: 'high' })),
    ...pins(io([32, 33]), [...ALL, 'adc'])
  ],
  fixed: [
    { pin: 'IO0', role: 'strap', note: 'Startart: Low beim Reset = Download; BOOT-Taster und 10 kΩ nach 3,3 V' },
    { pin: 'IO2', role: 'strap', note: 'muss für den Download Low oder offen sein (interner Pull-down)' },
    { pin: 'IO5', role: 'strap', note: 'SDIO-Zeitverhalten, beim Start High' },
    { pin: 'IO12', role: 'strap', note: 'MTDI wählt die Flash-Spannung – beim Start Low (interner Pull-down), sonst startet das Modul nicht' },
    { pin: 'IO15', role: 'strap', note: 'schaltet die Startmeldungen, beim Start High' },
    { pin: 'TXD0/IO1', role: 'prog', note: 'UART0 TX – Programmieren und Startmeldungen' }, { pin: 'RXD0/IO3', role: 'prog', note: 'UART0 RX – Programmieren' },
    { pin: 'EN', role: 'reset', note: '10 kΩ / 1 µF und RESET-Taster' }
  ],
  open: ['IO2', 'IO5', 'IO12', 'IO15'],
  adc: { vMax: 2.45, text: 'ADC1 (IO32–IO39), mit 11 dB Dämpfung bis rund 2,45 V' },
  prog: 'uart', can: true,
  count: 'Impulszähler PCNT in Hardware, sicher zählbar bis rund 20 MHz', pwm: '',
  choice: 'ESP32-WROOM-32E mit Reset-Glied, BOOT- und RESET-Taster, Programmieren über UART0',
  why: 'WLAN und Bluetooth (Classic und LE), zwei Kerne mit 240 MHz. Als zertifiziertes Modul (CE/FCC) bringt es Antenne, Quarz und Flash mit. Kein USB im Chip – programmiert wird über UART0 (TXD0/RXD0).',
  risks: ['Die Antenne gehört an die Platinenkante; darunter auf allen Lagen kein Kupfer.', 'Sendespitzen bis 0,5 A: 10 µF und 100 nF dicht am VDD-Pin.', 'IO0, IO2, IO5, IO12 und IO15 legen die Startart fest – sie bleiben frei. IO12 darf beim Start nicht auf High liegen.', 'IO34, IO35, SENSOR_VP und SENSOR_VN sind reine Eingänge ohne internen Pull-up.'],
  source: 'Espressif ESP32-WROOM-32E Datenblatt (Pin Definitions, Strapping Pins, Peripheral Schematics); ESP32 Datenblatt (ADC)'
}

// ESP32-C3-WROOM-02: ADC1 = IO0–IO4 (IO2 ist Strapping-Pin und bleibt frei); kein PCNT.
const C3_ALL: PinCap[] = ['out', 'in', 'pu', 'pwm', 'sda', 'scl', 'tx', 'rx']
const SPEC_ESP32C3: ControllerSpec = {
  symbol: 'RF_Module:ESP32-C3-WROOM-02', footprint: 'RF_Module:ESP32-C3-WROOM-02', supply: 'rail', vMin: 3.0, iPeak: 0.5, iAvg: 0.1,
  free: [
    ...pins(io([5, 6, 7, 10]), C3_ALL), ...pins(io([4, 3, 1, 0]), [...C3_ALL, 'adc']),
    // U0TXD und U0RXD: Pull-up beim Reset (ESP32-C3 Series Datasheet, Pin Overview)
    ...pins(['IO21/TXD'], C3_ALL, 'UART0 TX: gibt beim Start Meldungen aus').map((p): FreePin => ({ ...p, boot: 'high' })), ...pins(['IO20/RXD'], C3_ALL, 'UART0 RX').map((p): FreePin => ({ ...p, boot: 'high' }))
  ],
  fixed: [
    { pin: 'IO2', role: 'strap', note: 'Startart: beim Reset High – 10 kΩ nach 3,3 V' },
    { pin: 'IO8', role: 'strap', note: 'Startart: beim Reset High (für den Download nötig) – 10 kΩ nach 3,3 V' },
    { pin: 'IO9', role: 'strap', note: 'Startart: Low beim Reset = Download; BOOT-Taster und 10 kΩ nach 3,3 V' },
    { pin: 'IO18', role: 'usb', note: 'USB D−, USB-Serial/JTAG' }, { pin: 'IO19', role: 'usb', note: 'USB D+, USB-Serial/JTAG' },
    { pin: 'EN', role: 'reset', note: '10 kΩ / 1 µF und RESET-Taster' }
  ],
  open: [],
  adc: { vMax: 2.5, text: 'ADC1 (IO0–IO4), mit 11 dB Dämpfung bis rund 2,5 V' },
  prog: 'usb', usbPins: ['IO19', 'IO18'], can: true,
  count: 'kein Impulszähler in Hardware: gezählt wird per Interrupt, sicher nur bis einige 10 kHz', pwm: 'Der ESP32-C3 hat 6 PWM-Kanäle (LEDC).',
  choice: 'ESP32-C3-WROOM-02 mit Reset-Glied, BOOT- und RESET-Taster, USB direkt am Modul',
  why: 'WLAN und Bluetooth LE, ein RISC-V-Kern mit 160 MHz und USB-Serial/JTAG eingebaut – günstiger und kleiner als der ESP32-S3, dafür nur 10 freie Pins. Als zertifiziertes Modul bringt es Antenne, Quarz und Flash mit. Die Bauform ESP32-C3-MINI-1 fehlt in der Bauteilbibliothek; gebaut wird das WROOM-02 mit demselben Chip.',
  risks: ['Die Antenne gehört an die Platinenkante; darunter auf allen Lagen kein Kupfer.', 'Sendespitzen bis 0,5 A: 10 µF und 100 nF dicht am 3V3-Pin.', 'IO2, IO8 und IO9 legen die Startart fest – IO2 und IO8 liegen über 10 kΩ an 3,3 V, IO9 am BOOT-Taster.', 'Nur 10 freie Pins; IO20/IO21 (UART0) werden zuletzt vergeben, IO21 gibt beim Start Meldungen aus.'],
  source: 'Espressif ESP32-C3-WROOM-02 Datenblatt (Pin Definitions, Strapping Pins, Peripheral Schematics)'
}

// ESP-12F (ESP8266EX): GPIO6–11 hängen am Flash. GPIO16 kann weder PWM noch I²C noch Interrupt. Ein Analogeingang (0–1,0 V).
const E8_IO: PinCap[] = ['out', 'in', 'pu', 'pwm', 'sda', 'scl']
const SPEC_ESP8266: ControllerSpec = {
  symbol: 'RF_Module:ESP-12F', footprint: 'RF_Module:ESP-12E', supply: 'rail', vMin: 3.0, iPeak: 0.5, iAvg: 0.1,
  free: [
    ...pins(['ADC'], ['adc'], 'einziger Analogeingang, 0–1,0 V'),
    ...pins(['GPIO4', 'GPIO5'], E8_IO),
    // MTDI/MTCK/MTMS: interner Pull-up (30–100 kΩ) nach dem Reset, bis die Firmware die Pins stellt (ESP8266 Pin List „At Reset")
    ...pins(['GPIO12', 'GPIO13', 'GPIO14'], E8_IO, 'beim Start über den internen Pull-up High').map((p): FreePin => ({ ...p, boot: 'high' })),
    ...pins(['GPIO16'], ['out', 'in'], 'kein PWM, kein I²C, kein Interrupt; beim Start High').map((p): FreePin => ({ ...p, boot: 'high' }))
  ],
  fixed: [
    { pin: 'GPIO0', role: 'strap', note: 'Startart: Low beim Reset = Programmieren; BOOT-Taster und 10 kΩ nach 3,3 V' },
    { pin: 'GPIO2', role: 'strap', note: 'muss beim Start High sein – 10 kΩ nach 3,3 V (auf dem Modul hängt hier die blaue LED)' },
    { pin: 'GPIO15', role: 'strap', note: 'muss beim Start Low sein – 10 kΩ nach Masse' },
    { pin: 'GPIO1/TXD', role: 'prog', note: 'UART0 TX – Programmieren und Startmeldungen' }, { pin: 'GPIO3/RXD', role: 'prog', note: 'UART0 RX – Programmieren' },
    { pin: 'EN', role: 'reset', note: 'Chip-Freigabe, 10 kΩ nach 3,3 V' }, { pin: '~{RST}', role: 'reset', note: '10 kΩ nach 3,3 V, 100 nF und RESET-Taster' },
    ...['CS0', 'MISO', 'GPIO9', 'GPIO10', 'MOSI', 'SCLK'].map((pin): FixedPin => ({ pin, role: 'flash', note: 'am SPI-Flash des Moduls – nicht beschalten' }))
  ],
  open: ['CS0', 'MISO', 'GPIO9', 'GPIO10', 'MOSI', 'SCLK'],
  adc: { vMax: 1.0, text: 'der eine Analogeingang (Pin ADC) misst nur 0 bis 1,0 V' },
  prog: 'uart', can: false,
  count: 'kein Impulszähler in Hardware: gezählt wird per Interrupt, sicher nur bis einige 10 kHz',
  pwm: 'Der ESP8266 erzeugt PWM in Software (Vorgabe 1 kHz, 10 Bit) – für LED-Dimmen und Lasten ausreichend, bei hohen Frequenzen ungenau.',
  choice: 'ESP8266 als Modul ESP-12F mit Pull-ups an EN, RST, GPIO0 und GPIO2, Pull-down an GPIO15, BOOT- und RESET-Taster, Programmieren über UART0',
  why: 'WLAN (2,4 GHz) für einfache Steuerungen, ein Kern mit 80 MHz, 4 MB Flash auf dem Modul. Günstig und sehr verbreitet (Tasmota, ESPHome, WLED). Kein USB und kein Bluetooth; nur 6 freie Pins und ein Analogeingang.',
  risks: ['Die Antenne gehört an die Platinenkante; darunter auf allen Lagen kein Kupfer.', 'Sendespitzen bis rund 0,5 A: 10 µF und 100 nF dicht am VCC-Pin, sonst setzt das Modul beim Senden zurück.', 'GPIO0, GPIO2 und GPIO15 legen die Startart fest und bleiben frei (GPIO0/GPIO2 High, GPIO15 Low).', 'Ein GPIO liefert höchstens 12 mA. GPIO16 kann kein PWM.', 'Der Analogeingang verträgt nur 0 bis 1,0 V.'],
  source: 'Espressif ESP8266EX Datenblatt (Pin Definitions, Strapping, ADC) und Ai-Thinker ESP-12F Datenblatt'
}

// Raspberry Pi Pico / Pico W als Steckmodul: eigener Schaltregler (3V3 OUT bis 300 mA für die Platine), Micro-USB auf dem Modul.
// UART0 = GPIO0/1, I²C0 = GPIO4/5 (übliche Vorgaben) – fest zugeordnet, damit TX/RX und SDA/SCL immer zum selben Block gehören.
const PICO_IO: PinCap[] = ['out', 'in', 'pu', 'pwm']
const picoSpec = (w: boolean): ControllerSpec => ({
  symbol: w ? 'MCU_Module:RaspberryPi_Pico_W' : 'MCU_Module:RaspberryPi_Pico', footprint: 'Module:RaspberryPi_Pico_Common_THT', supply: 'module', vMin: 1.8, iPeak: 0.3, iAvg: 0.1,
  free: [
    ...[2, 3, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22].map((n): FreePin => ({ pin: 'GPIO' + n, caps: n % 2 ? [...PICO_IO, 'cnt'] : PICO_IO })),
    ...pins(['GPIO26_ADC0', 'GPIO27_ADC1', 'GPIO28_ADC2'], [...PICO_IO, 'adc']),
    { pin: 'GPIO0', caps: [...PICO_IO, 'tx'], note: 'UART0 TX' }, { pin: 'GPIO1', caps: [...PICO_IO, 'rx', 'cnt'], note: 'UART0 RX' },
    { pin: 'GPIO4', caps: [...PICO_IO, 'sda'], note: 'I²C0 SDA' }, { pin: 'GPIO5', caps: [...PICO_IO, 'scl', 'cnt'], note: 'I²C0 SCL' }
  ],
  fixed: [
    { pin: 'RUN', role: 'reset', note: 'Low = Reset; RESET-Taster nach Masse' },
    { pin: '3V3_EN', role: 'reset', note: 'schaltet den Regler des Moduls; offen = an' },
    { pin: 'ADC_VREF', role: 'analog', note: 'Referenz des ADC, auf dem Modul aus 3,3 V gefiltert' },
    { pin: 'AGND', role: 'analog', note: 'Analogmasse, auf dem Modul mit Masse verbunden' }
  ],
  open: ['3V3_EN', 'ADC_VREF', 'AGND'],
  adc: { vMax: 3.3, text: 'drei Analogeingänge (GPIO26–GPIO28), 0 bis 3,3 V' },
  prog: 'module', can: false,
  count: 'Zähleingang über einen PWM-Block (Kanal B, ungerade GPIOs), zählbar bis in den MHz-Bereich', pwm: '',
  choice: `Raspberry Pi Pico${w ? ' W' : ''} als Steckmodul auf zwei 20-poligen Buchsenleisten, RESET-Taster an RUN`,
  why: `RP2040 mit zwei Kernen (133 MHz), 2 MB Flash, 26 freie GPIOs${w ? ', WLAN und Bluetooth LE' : ''}. Das Modul bringt Quarz, Flash, Schaltregler und die Micro-USB-Buchse zum Programmieren mit (BOOTSEL-Taster auf dem Modul) – auf der Platine entfällt das alles.`,
  risks: ['Der 3,3-V-Ausgang des Moduls liefert der Platine höchstens rund 300 mA.', 'Die GPIOs vertragen nur 3,3 V.', 'Das Modul ragt mit der USB-Buchse an die Platinenkante; unter dem Modul keine hohen Bauteile.', ...(w ? ['Antenne des Pico W am Modulende gegenüber der USB-Buchse: dort kein Kupfer und kein Metall in der Nähe.'] : [])],
  source: `Raspberry Pi Pico${w ? ' W' : ''} Datenblatt (Pinout, Kap. „Powering Pico“) und RP2040 Datenblatt`
})

// ATmega328P-AU an 3,3 V mit 8-MHz-Quarz (wie Arduino Pro Mini 3,3 V): laut Datenblatt (Speed Grades) sind 10 MHz ab 2,7 V und
// 20 MHz ab 4,5 V erlaubt, dazwischen linear – bei 3,3 V also rund 13 MHz, 16 MHz erst ab rund 3,8 V. ISP über PB3–PB5, Reset an PC6. ADC6/ADC7 sind reine Analogeingänge (nur TQFP).
const AVR_IO: PinCap[] = ['out', 'in', 'pu']
const SPEC_ATMEGA328: ControllerSpec = {
  symbol: 'MCU_Microchip_ATmega:ATmega328P-A', footprint: 'Package_QFP:TQFP-32_7x7mm_P0.8mm', supply: 'rail', vMin: 2.7, iPeak: 0.1, iAvg: 0.05,
  free: [
    ...pins(['ADC6', 'ADC7'], ['adc'], 'nur Analogeingang'),
    ...pins(['PD2', 'PD4', 'PD7', 'PB0'], AVR_IO), ...pins(['PC0', 'PC1', 'PC2', 'PC3'], [...AVR_IO, 'adc']),
    ...pins(['PD3', 'PD6', 'PB1', 'PB2'], [...AVR_IO, 'pwm']), ...pins(['PD5'], [...AVR_IO, 'pwm', 'cnt'], 'T1: Zähleingang von Timer 1'),
    ...pins(['PC4'], [...AVR_IO, 'sda'], 'I²C SDA'), ...pins(['PC5'], [...AVR_IO, 'scl'], 'I²C SCL'),
    ...pins(['PD1'], [...AVR_IO, 'tx'], 'UART TX'), ...pins(['PD0'], [...AVR_IO, 'rx'], 'UART RX')
  ],
  fixed: [
    { pin: 'PB3', role: 'prog', note: 'ISP MOSI' }, { pin: 'PB4', role: 'prog', note: 'ISP MISO' }, { pin: 'PB5', role: 'prog', note: 'ISP SCK' },
    { pin: '~{RESET}/PC6', role: 'reset', note: '10 kΩ nach 3,3 V, RESET-Taster, ISP' },
    { pin: 'XTAL1/PB6', role: 'clock', note: 'Quarz 8 MHz' }, { pin: 'XTAL2/PB7', role: 'clock', note: 'Quarz 8 MHz' },
    { pin: 'AREF', role: 'analog', note: '100 nF nach Masse' }
  ],
  open: [],
  adc: { vMax: 3.3, text: 'Analogeingänge ADC6, ADC7 und PC0–PC3, Referenz AVCC (0 bis 3,3 V)' },
  prog: 'isp', can: false,
  count: 'Zähleingang T1 (PD5) von Timer 1, zählbar bis rund 3 MHz (unter 40 % des 8-MHz-Takts)',
  pwm: 'PWM nur an PD3, PD5, PD6, PB1 und PB2.',
  choice: 'ATmega328P-AU (TQFP-32) an 3,3 V mit 8-MHz-Quarz, RESET-Taster und 6-poligem ISP-Stecker',
  why: 'Der Controller des Arduino Uno/Nano – ohne Funk, sparsam und robust. Betrieb an 3,3 V mit 8 MHz (wie Arduino Pro Mini 3,3 V): So passen alle 3,3-V-Bausteine der Platine ohne Pegelwandler; 16 MHz sind erst ab rund 3,8 V zulässig (bei 3,3 V höchstens rund 13 MHz). Programmiert wird über den ISP-Stecker.',
  risks: ['Ab Werk läuft der Chip mit dem internen 8-MHz-Oszillator und Teiler 8 (1 MHz): Die Fuses einmal über ISP auf den externen Quarz stellen (z. B. Bootloader „Arduino Pro Mini 3,3 V, 8 MHz“ brennen).', 'Der ISP-Stecker führt 3,3 V: Programmiergerät auf 3,3 V stellen und die Platine nicht aus dem Programmiergerät mit 5 V speisen.', 'Kein Funk, kein USB, kein CAN; ein UART (PD0/PD1), I²C fest an PC4/PC5, PWM nur an fünf Pins.', 'Je 100 nF dicht an VCC und AVCC; den Quarz mit seinen 18-pF-Kondensatoren dicht an XTAL1/XTAL2.'],
  source: 'Microchip ATmega328P Datenblatt (Pin Configurations, Speed Grades, System Clock, ADC)'
}

// STM32F103C8T6 im LQFP-48, Pins nach ST DS5319 Rev 20, Tab. 5. PC13–PC15 (höchstens 3 mA), PA11/PA12 (USB) sowie PA15, PB3, PB4 (nach dem Reset JTAG) bleiben offen.
const STM_IO: PinCap[] = ['out', 'in', 'pu']
const SPEC_STM32F103: ControllerSpec = {
  symbol: 'MCU_ST_STM32F1:STM32F103C8Tx', footprint: 'Package_QFP:LQFP-48_7x7mm_P0.5mm', supply: 'rail', vMin: 2.0, iPeak: 0.1, iAvg: 0.05,
  free: [
    ...pins(['PB12', 'PB13', 'PB14', 'PB15', 'PB5'], STM_IO), ...pins(['PA4', 'PA5'], [...STM_IO, 'adc']),
    ...pins(['PA8'], [...STM_IO, 'pwm'], 'TIM1'), ...pins(['PA6', 'PA7', 'PB0', 'PB1'], [...STM_IO, 'pwm', 'adc'], 'TIM3'), ...pins(['PA1'], [...STM_IO, 'pwm', 'adc'], 'TIM2'),
    ...pins(['PB10'], [...STM_IO, 'tx'], 'USART3 TX'), ...pins(['PB11'], [...STM_IO, 'rx'], 'USART3 RX'), ...pins(['PA2'], [...STM_IO, 'adc', 'tx'], 'USART2 TX'), ...pins(['PA3'], [...STM_IO, 'adc', 'rx'], 'USART2 RX'),
    ...pins(['PA0'], [...STM_IO, 'adc', 'cnt'], 'TIM2_ETR'), ...pins(['PA9'], [...STM_IO, 'pwm'], 'TIM1, USART1 TX'), ...pins(['PA10'], [...STM_IO, 'pwm'], 'TIM1, USART1 RX'),
    ...pins(['PB9'], [...STM_IO, 'cantx'], 'CAN TX (umgelegt)'), ...pins(['PB8'], [...STM_IO, 'canrx'], 'CAN RX (umgelegt)'), ...pins(['PB7'], [...STM_IO, 'sda'], 'I²C1 SDA'), ...pins(['PB6'], [...STM_IO, 'scl'], 'I²C1 SCL')
  ],
  fixed: [
    { pin: 'PA13', role: 'prog', note: 'SWDIO' }, { pin: 'PA14', role: 'prog', note: 'SWCLK' }, { pin: 'NRST', role: 'reset', note: '100 nF, RESET-Taster, SWD' },
    { pin: 'BOOT0', role: 'strap', note: '10 kΩ nach Masse: Start aus dem Flash' }, { pin: 'PB2', role: 'strap', note: 'BOOT1, 10 kΩ nach Masse' },
    { pin: 'PD0', role: 'clock', note: 'Quarz 8 MHz' }, { pin: 'PD1', role: 'clock', note: 'Quarz 8 MHz' },
    { pin: 'PC13', role: 'clock', note: 'höchstens 3 mA' }, { pin: 'PC14', role: 'clock', note: 'Uhrenquarz' }, { pin: 'PC15', role: 'clock', note: 'Uhrenquarz' },
    { pin: 'PA11', role: 'usb', note: 'USB D−' }, { pin: 'PA12', role: 'usb', note: 'USB D+' }, { pin: 'PA15', role: 'prog', note: 'nach dem Reset JTAG' }, { pin: 'PB3', role: 'prog', note: 'nach dem Reset JTAG' }, { pin: 'PB4', role: 'prog', note: 'nach dem Reset JTAG' }
  ],
  open: ['PC13', 'PC14', 'PC15', 'PA11', 'PA12', 'PA15', 'PB3', 'PB4'],
  adc: { vMax: 3.3, text: 'Analogeingänge PA0–PA7, PB0 und PB1, 12 Bit, Referenz VDDA (0 bis 3,3 V)' },
  prog: 'swd', can: true,
  count: 'Zähleingang TIM2_ETR (PA0), in Hardware gezählt',
  pwm: 'PWM an PA1, PA6–PA10, PB0 und PB1.',
  choice: 'STM32F103C8T6 (LQFP-48, Cortex-M3) an 3,3 V mit 8-MHz-Quarz, RESET-Taster und SWD-Stiftleiste',
  why: 'Bewährter Controller ohne Funk, mit CAN, 12-Bit-Wandler und vielen Zeitgebern; gleiche Bauart wie die verbreiteten „Blue Pill“-Platinen. Programmiert und gedebuggt wird über SWD mit einem ST-LINK.',
  risks: ['Kein Funk. Der USB-Anschluss des Chips ist hier nicht beschaltet (Quarz und 1,5 kΩ an D+ wären nötig).', 'USB und CAN teilen sich im STM32F103 Speicher und lassen sich nicht zugleich nutzen.', 'CAN liegt auf PB8/PB9: In der Firmware das Umlegen (Remap) einschalten.', 'Ein ST-LINK zum Programmieren gehört nicht zur Platine.'],
  source: 'ST DS5319 Rev 20 (STM32F103x8/xB), Tab. 5'
}

/** Bauteile, die man zählt – „Pico 2 Relais" kann „Pico und 2 Relais" heißen, „4 Stück Relais" ist keine Stückzahl der Platine. */
export const COUNTED_PART = '(?:(?:dc|status|rote|grüne|gelbe|blaue|weiße|kleine|große|\\d+\\s*-?\\s*v)[\\s-]+)?[a-zäöüß-]*(?:relais|relay|motor|\\bleds?\\b|taster|button|ventil|lüfter|pumpe|lampe|eingäng|ausgäng|optokoppler|sensor|servo|kan[aä]l|outputs?\\b|inputs?\\b|leuchtdiode|streifen|endschalter|klemme|last(?:en)?\\b)'
/** „Pico 2 Relais" ohne Komma: Ob der Pico 2 (RP2350) oder ein Pico und zwei Relais gemeint sind, steht nicht da. */
export const PICO_2_WHAT = new RegExp(`\\bpico[- ]?2\\s+${COUNTED_PART}`)
/** Platinennamen, die es mit ESP8266 und mit ESP32 gibt („NodeMCU ESP32", „Wemos D1 mini ESP32", „Lolin32") – der Chip entscheidet. */
const NOT_ESP32 = '(?<!esp-?\\s?32[^.;,]{0,20})', NOT_ESP32_AFTER = '(?![^.;,]{0,20}(?:esp-?\\s?32|lolin-?32|\\bs[23]\\b|\\bc3\\b|32s\\b))'

/** Reihenfolge = Erkennungsreihenfolge: genaue Bezeichnungen vor allgemeinen. */
export const CONTROLLERS: Controller[] = [
  { id: 'esp32s3', short: 'ESP32-S3', name: 'ESP32-S3-WROOM-1', available: true, block: 'esp32s3', radio: 'WLAN und Bluetooth LE', usb: true, re: '\\besp[- ]?32[- ]?s3\\w*', spec: SPEC_ESP32S3 },
  { id: 'esp32c3', short: 'ESP32-C3', name: 'ESP32-C3-WROOM-02', available: true, block: 'esp32c3', radio: 'WLAN und Bluetooth LE', usb: true, re: '\\besp[- ]?32[- ]?c3\\w*|\\bc3[- ]mini\\b', spec: SPEC_ESP32C3 },
  { id: 'esp32c6', short: 'ESP32-C6', name: 'ESP32-C6 (Modul)', available: false, radio: 'WLAN, Bluetooth LE, Zigbee/Thread', usb: true, re: '\\besp[- ]?32[- ]?c6\\w*' },
  { id: 'esp32s2', short: 'ESP32-S2', name: 'ESP32-S2 (Modul)', available: false, radio: 'WLAN', usb: true, re: '\\besp[- ]?32[- ]?s2\\w*' },
  // weitere ESP32-Familien ohne Baustein: erkannt und ehrlich gemeldet, statt still als ESP32-S3 gebaut
  { id: 'esp32other', short: 'ESP32 (andere Variante)', name: 'ESP32-C2/C5/H2/P4, ESP32-PICO, ESP32-CAM, WROVER', available: false, re: '\\besp[- ]?32[- ]?(?:c[25]|h[24]|p4|pico|cam|wrover)\\w*' },
  { id: 'esp32wroom32', short: 'ESP32 (WROOM-32)', name: 'ESP32-WROOM-32E', available: true, block: 'esp32wroom32', spec: SPEC_ESP32, radio: 'WLAN und Bluetooth', usb: false, re: '\\besp[- ]?32[- ]?wroom(?:[- ]?32\\w*)?(?![- ]?1)\\b|\\bwroom[- ]?32[a-z]?\\b|\\besp[- ]?32[- ]?dev[- ]?kit\\w*|\\bnodemcu[- ]?(?:esp[- ]?)?32s?\\b|\\blolin[- ]?32\\w*|\\bd1[- ]?mini[- ]?esp[- ]?32\\b|\\besp[- ]?32[- ]?(?:nodemcu|d1[- ]?mini)\\b' },
  { id: 'esp8266', short: 'ESP8266', name: 'ESP8266 (ESP-12F)', available: true, block: 'esp8266', spec: SPEC_ESP8266, radio: 'WLAN', usb: false, re: '\\besp[- ]?8266\\w*|\\besp-?(?:12[efs]?|01s?|07s?)\\b|' + NOT_ESP32 + '(?:\\bnodemcu\\b|\\bd1[- ]?mini\\b|\\bwemos\\b)' + NOT_ESP32_AFTER },
  // Pico 2 / RP2350 ist ein anderer Chip – eigener Eintrag vor dem Pico, damit er nicht still als Pico gebaut wird
  { id: 'rp2350', short: 'Raspberry Pi Pico 2 / RP2350', name: 'RP2350 bzw. Raspberry Pi Pico 2', available: false, usb: true, re: `\\brp235\\d\\w*|\\bpico[- ]?2(?:[- ]?w)?\\b(?![.,]\\d)(?!\\s*(?:x\\b|×|-?kanal|-?fach|-?\\s*(?:v|volt|a|ma|w|watt|mm|cm)(?![a-zäöüß])))(?!\\s+${COUNTED_PART})` },
  { id: 'picow', short: 'Raspberry Pi Pico W', name: 'Raspberry Pi Pico W (Steckmodul, RP2040)', available: true, block: 'picow', spec: picoSpec(true), radio: 'WLAN und Bluetooth LE', usb: true, re: '\\bpico[- ]?w\\b' },
  { id: 'pico', short: 'Raspberry Pi Pico', name: 'Raspberry Pi Pico (Steckmodul, RP2040)', available: true, block: 'pico', spec: picoSpec(false), radio: '', usb: true, re: '\\brp2040\\b|raspberry[- ]?pi[- ]?pico\\w*|\\bpi[- ]pico\\b' },
  { id: 'arduino', short: 'Arduino-Platine', name: 'Arduino Uno/Nano/Mega als Steckmodul', available: false, re: '\\barduino[- ](?:uno|nano|mega|micro|leonardo|due|pro[- ]?mini)\\b' },
  // „Arduino" ohne Typ: welche Platine gemeint ist, steht nicht da – nie still einen anderen Controller bauen, sondern fragen
  { id: 'arduinoany', short: 'Arduino (ohne Typ)', name: 'Arduino ohne Angabe der Platine', available: false, re: '\\barduino\\b(?![- ]?(?:ide|kompatib|compatib|programm|sketch|framework|code|bibliothek|librar|core|umgebung|software))' },
  { id: 'atmega328', short: 'ATmega328P', name: 'ATmega328P-AU (TQFP-32, 3,3 V / 8 MHz)', available: true, block: 'atmega328', spec: SPEC_ATMEGA328, radio: '', usb: false, re: '\\batmega[- ]?328\\w*' },
  { id: 'atmega', short: 'ATmega (anderer Typ)', name: 'ATmega außer ATmega328P (z. B. ATmega32U4, ATmega2560)', available: false, re: '\\batmega\\w*' },
  { id: 'attiny', short: 'ATtiny', name: 'ATtiny', available: false, re: '\\battiny\\w*' },
  { id: 'stm32f103', short: 'STM32F103', name: 'STM32F103C8T6 (LQFP-48, Cortex-M3)', available: true, block: 'stm32f103', spec: SPEC_STM32F103, radio: '', usb: false, re: '\\bstm32[- ]?f103\\w*|\\bblue[- ]?pill\\b|\\bstm32\\b(?!\\s*black)(?![- ]?[a-z]{1,2}\\d)' },
  { id: 'stm32', short: 'STM32', name: 'STM32/STM8', available: false, re: '\\bstm(?:32|8)\\w*' },
  { id: 'nrf52', short: 'nRF52', name: 'nRF51/nRF52', available: false, re: '\\bnrf5\\d\\w*' },
  { id: 'pic', short: 'PIC', name: 'PIC-Mikrocontroller', available: false, re: '\\bpic(?:1[0268]|32)\\w*' },
  { id: 'samd', short: 'SAMD', name: 'SAMD (z. B. SAMD21)', available: false, re: '\\bsamd\\d\\w*' },
  { id: 'msp430', short: 'MSP430', name: 'MSP430', available: false, re: '\\bmsp430\\w*' },
  { id: 'teensy', short: 'Teensy', name: 'Teensy-Platine', available: false, re: '\\bteensy\\b' },
  { id: 'ch32v', short: 'CH32V', name: 'CH32V (z. B. CH32V003)', available: false, re: '\\bch32v?\\d\\w*' }
]

export const controllerById = (id: string | undefined): Controller | undefined => CONTROLLERS.find(c => c.id === id)
/** Controller mit geprüftem Baustein – nur diese stehen in Fragen und Werkzeugen zur Wahl. */
export const availableControllers = (): Controller[] => CONTROLLERS.filter(c => c.available)
/** Gibt es für diese Kennung einen Baustein? 'none' ist keine Controller-Kennung. */
export const isAvailable = (id: string): boolean => !!controllerById(id)?.available
/** Kurzer Name zur Kennung; unbekannte Kennungen bleiben, wie sie sind. */
export const controllerShort = (id: string): string => controllerById(id)?.short ?? id
/** Alle Kennungen, die im Feld mcu stehen dürfen. */
export const MCU_IDS: string[] = [...CONTROLLERS.map(c => c.id), MCU_NONE]

/**
 * Erster Controller, den der (klein geschriebene) Text nennt. test entscheidet je Muster, ob es zählt – der Parser prüft
 * damit auch Verneinungen („kein STM32"); Vorgabe: einfache Suche.
 */
export function findController(text: string, test: (re: string) => boolean = re => new RegExp(re).test(text)): Controller | undefined {
  return CONTROLLERS.find(c => test(c.re))
}
/** Kennung aus einem Feldwert des Modells („ESP32-S3", „esp8266", „ESP-12F") – undefined, wenn nichts passt. */
export function controllerFromValue(v: string): Controller | undefined {
  const t = v.toLowerCase().trim()
  return controllerById(t) ?? controllerById(t.replace(/[^a-z0-9]/g, '')) ?? findController(t)
}
/** „ESP32-S3 (WLAN und Bluetooth LE, USB)" – für Fragen und die Liste der Werkzeuge. */
export function controllerLine(c: Controller): string {
  const extra = [...(c.radio === undefined ? [] : [c.radio || 'kein Funk']), ...(c.usb === undefined ? [] : [c.usb ? 'USB' : 'kein USB'])].join(', ')
  return extra ? `${c.short} (${extra})` : c.short
}
/** Pinregeln eines baubaren Controllers – undefined für 'none' und für Controller ohne Baustein. */
export const controllerSpec = (id: string | undefined): ControllerSpec | undefined => { const c = controllerById(id); return c?.available ? c.spec : undefined }
const CAP_TEXT: Record<PinCap, string> = { cantx: 'CAN TX', canrx: 'CAN RX', out: 'Ausgang', in: 'Eingang', pu: 'Pull-up', pwm: 'PWM', adc: 'ADC', sda: 'I²C SDA', scl: 'I²C SCL', tx: 'UART TX', rx: 'UART RX', cnt: 'Zähler' }
const ROLE_TEXT: Record<FixedPin['role'], string> = { strap: 'Startart (Strapping)', flash: 'Flash/Speicher', usb: 'USB', prog: 'Programmieren', clock: 'Takt', reset: 'Reset/Freigabe', analog: 'Analogteil' }
/** GPIO-Tabelle eines Controllers: je Pin, ob er frei vergeben wird, was er kann und warum er sonst belegt ist. */
export function gpioTable(id: string): { pin: string; free: boolean; can: string; note: string }[] {
  const s = controllerSpec(id)
  if (!s) return []
  return [
    ...s.free.map(p => ({ pin: p.pin, free: true, can: p.caps.map(c => CAP_TEXT[c]).join(', '), note: p.note ?? '' })),
    ...s.fixed.map(p => ({ pin: p.pin, free: false, can: ROLE_TEXT[p.role], note: p.note }))
  ]
}
/** „verfügbar: ESP32-S3" – ein Satzteil, der die echte Auswahl nennt. */
export const availableText = (): string => availableControllers().map(c => c.short).join(', ') || 'keiner'
