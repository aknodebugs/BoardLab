// Pin-Daten der Controller: Pegel beim Start, gesperrte Pins, Reset, Versorgung, Stützkondensatoren, Quarz, Programmieranschluss, Spannungsfestigkeit.
// Jede Zeile nennt Dokument, Kapitel oder Tabelle und den Tag, an dem sie dort nachgelesen wurde. Was nicht nachgelesen ist, steht als `gaps` dabei
// und wird von den Prüfungen als „nicht geprüft" gemeldet – nie als in Ordnung.
import type { Footprint } from '../model'
import { mpnOf } from '../export/jlc'

export interface PinSource { doc: string; where: string; url: string; checked: string }
const src = (doc: string, where: string, url: string): PinSource => ({ doc, where, url, checked: '2026-12-25' })
export const srcText = (s: PinSource) => `${s.doc}, ${s.where} (${s.url}, nachgelesen ${s.checked})`

/** Pin mit festem Pegel beim Start. `pin` wird gegen die Teile eines Pinnamens geprüft („PA14-BOOT0" → PA14, BOOT0). */
export interface StartPin {
  pin: RegExp; name: string
  need: 'low' | 'high'
  why: string
  /** Der Eingang hat keinen dokumentierten eigenen Pull: offen = Pegel nicht festgelegt */
  openBad?: boolean
  /** Options-Bits können den Pin abschalten – dann gilt der Befund nicht */
  option?: string
  src: PinSource
}
/** Versorgungspin. farad = Kondensator je Pin, extra = zusätzlich je Netz oder Gehäuse */
export interface SupplyPin { pin: RegExp; name: string; must: boolean; farad?: number; extra?: number; /** Kernspannung statt Hauptversorgung: Nennwert und höchster Betriebswert (V) */ core?: CoreVolt; why: string; src: PinSource }
export interface CoreVolt { nom: number; max?: number; src: PinSource }
/** Ausgang eines eingebauten Reglers: Kondensator Pflicht, nie von außen speisen */
export interface CorePin { pin: RegExp; name: string; /** Summe nach Zahl der getrennten Netze */ farad?: { one: number; each: number }; /** Nennspannung dieses Ausgangs (V) */ volt?: number; why: string; bypass?: RegExp; src: PinSource }
export interface McuSpec {
  id: string; name: string; re: RegExp; not?: RegExp
  start: StartPin[]
  reset?: { pin: RegExp; name: string; /** interner Pull-up */ rpu?: [number, number]; pullMin?: number; pullMinWhy?: string; note: string; src: PinSource }
  /** Pull-up, den der Hersteller ausdrücklich verlangt */
  pullups?: { pin: RegExp; name: string; ohm: number; why: string; src: PinSource }[]
  supply: SupplyPin[]
  core?: CorePin[]
  crystal?: { pin: RegExp; mhz: number; /** erlaubter Bereich, wenn der Chip nicht auf eine Frequenz festgelegt ist */ range?: [number, number]; load?: string; src: PinSource }
  prog: { name: string; pins: RegExp[]; src: PinSource }
  /** Höchste Spannung der Versorgung (Absolute Maximum) */
  vddMax?: { v: number; src: PinSource }
  /** Höchste Spannung an einem GPIO über VDD; ft = nur bestimmte Pins vertragen mehr */
  io?: { over: number; ft?: { pin?: RegExp; over?: number; max?: number; text: string }; src: PinSource }
  /** USB-Datenleitungen: Serienwiderstand je Leitung */
  usb?: { pin: RegExp; ohm: number; src: PinSource }
  /** Bootleitung des Flash-Speichers: Taster nur über Widerstand */
  bootSel?: { pin: RegExp; ohm: number; src: PinSource }
  /** Pinnummern aus dem Datenblatt für Platinen ohne Pinnamen */
  pkgs?: { re: RegExp; /** gilt nur für diese Typen der Reihe */ chip?: RegExp; pads: number[]; pins: Record<string, string>; src: PinSource }[]
  /** Was zu diesem Controller nicht nachgelesen werden konnte */
  gaps?: string
}
const list = (s: string) => Object.fromEntries(s.trim().split(/\s+/).map(x => x.split(':') as [string, string]))

// ---------------------------------------------------------------- STM32
const ST = 'https://www.st.com/resource/en/'
const AN2586 = (w: string) => src('ST AN2586 Rev 8 „Getting started with STM32F10xxx hardware development"', w, `${ST}application_note/an2586-getting-started-with-stm32f10xxx-hardware-development-stmicroelectronics.pdf`)
const AN4080 = (w: string) => src('ST AN4080 „Getting started with STM32F0x1/x2/x8 hardware development"', w, `${ST}application_note/an4080-getting-started-with-stm32f0x1x2x8-hardware-development-stmicroelectronics.pdf`)
const AN4206 = (w: string) => src('ST AN4206 „Getting started with STM32F3 Series hardware development"', w, `${ST}application_note/an4206-getting-started-with-stm32f3-series-hardware-development-stmicroelectronics.pdf`)
const AN4488 = (w: string) => src('ST AN4488 Rev 7 „Getting started with STM32F4xxxx MCU hardware development"', w, `${ST}application_note/an4488-getting-started-with-stm32f4xxxx-mcu-hardware-development-stmicroelectronics.pdf`)
const AN5096 = (w: string) => src('ST AN5096 „Getting started with STM32G0 hardware development"', w, `${ST}application_note/an5096-getting-started-with-stm32g0-mcus-hardware-development-stmicroelectronics.pdf`)
const AN5093 = (w: string) => src('ST AN5093 „Getting started with STM32G4 Series hardware development"', w, `${ST}application_note/an5093-getting-started-with-stm32g4-series-hardware-development-boards-stmicroelectronics.pdf`)
const AN4555 = (w: string) => src('ST AN4555 „Getting started with STM32L4 Series hardware development"', w, `${ST}application_note/an4555-getting-started-with-stm32l4-series-and-stm32l4-series-hardware-development-stmicroelectronics.pdf`)
const AN4938 = (w: string) => src('ST AN4938 „Getting started with STM32H74xI/G and STM32H75xI/G hardware development"', w, `${ST}application_note/an4938-getting-started-with-stm32h74xig-and-stm32h75xig-mcu-hardware-development-stmicroelectronics.pdf`)
const DS103 = (w: string) => src('ST Datenblatt STM32F103x8/xB', w, `${ST}datasheet/stm32f103cb.pdf`)
const DS405 = (w: string) => src('ST Datenblatt STM32F405xx/407xx', w, `${ST}datasheet/stm32f405rg.pdf`)
const DS031 = (w: string) => src('ST Datenblatt STM32G031x4/x6/x8', w, `${ST}datasheet/stm32g031g8.pdf`)
const SWD = [/^(PA13|SWDIO|JTMS|TMS)$/, /^(PA14|SWCLK|JTCK|TCK)$/]
const BOOT_WHY = 'BOOT0 wird beim Reset gelesen: Low startet das eigene Programm aus dem Flash, High startet den eingebauten Bootloader bzw. den RAM – das eigene Programm läuft dann nicht.'
const NRST_NOTE = 'Ein Pull-up ist eingebaut. ST empfiehlt 100 nF von NRST nach Masse gegen Störimpulse.', NRST_GPIO = 'Als gewöhnlicher GPIO arbeitet der Pin erst, wenn die Options-Bits das festlegen und geladen sind.'
const nrst = (s: PinSource): McuSpec['reset'] => ({ pin: /^NRST$/, name: 'NRST', rpu: [25e3, 55e3], note: NRST_NOTE, src: s })
const vdd = (s: PinSource, bulk: number | undefined): SupplyPin => ({ pin: /^VDD(_?\d+|IO\d?|IOX?)?$/, name: 'VDD', must: true, farad: 100e-9, extra: bulk, why: `Je VDD-Pin 100 nF Keramik${bulk ? `, dazu einmal je Gehäuse mindestens ${String(bulk * 1e6).replace('.', ',')} µF` : ''}.`, src: s })
const vdda = (s: PinSource, extra?: number): SupplyPin => ({ pin: /^VDDA$/, name: 'VDDA', must: true, extra, why: 'VDDA versorgt Wandler, Oszillatoren und Reset. Der Pin muss auch ohne ADC an Plus liegen.', src: s })
const vbat = (s: PinSource): SupplyPin => ({ pin: /^VBAT$/, name: 'VBAT', must: true, why: 'Ohne Batterie gehört VBAT an VDD.', src: s })
const io4 = (s: PinSource): McuSpec['io'] => ({ over: 0.3, ft: { over: 4, text: 'Nur Pins mit der Kennzeichnung FT im Datenblatt vertragen mehr als VDD + 0,3 V, und nur ohne eingeschalteten internen Pull und nicht als Analogpin.' }, src: s })

// ---------------------------------------------------------------- Raspberry Pi
const RP2040 = (w: string) => src('Raspberry Pi „Hardware design with RP2040"', w, 'https://pip-assets.raspberrypi.com/categories/814-rp2040/documents/RP-008279-DS-2-hardware-design-with-rp2040.pdf')
const RP2350 = (w: string) => src('Raspberry Pi „Hardware design with RP2350"', w, 'https://pip-assets.raspberrypi.com/categories/1214-rp2350/documents/RP-008280-DS-2-hardware-design-with-rp2350.pdf')
const RP2040DS = src('Raspberry Pi „RP2040 Datasheet"', 'Kap. 5.5.3.1 „Absolute Maximum Ratings" und Kap. 5.5.4 (Versorgung)', 'https://pip-assets.raspberrypi.com/categories/814-rp2040/documents/RP-008371-DS-3-rp2040-datasheet.pdf')
const RP2350DS = src('Raspberry Pi „RP2350 Datasheet"', 'Kap. 14.9 „Electrical specifications", Tab. 1441 „Power Supply Specifications"', 'https://pip-assets.raspberrypi.com/categories/1214-rp2350/documents/RP-008373-DS-2-rp2350-datasheet.pdf')
const SS_WHY = 'QSPI_SS ist zugleich Chip-Select des Flash und Boot-Pin: Low beim Start führt in den USB-Bootloader (BOOTSEL) statt ins eigene Programm.'

// ---------------------------------------------------------------- Nordic, Microchip, WCH
const NRF = (t: '832' | '840', p: string, w: string) => src(`Nordic nRF52${t} Product Specification`, w, `https://docs.nordicsemi.com/r/bundle/ps_nrf52${t}/page/${p}.html`)
const AVRHW = src('Microchip AN2519 „AVR Microcontroller Hardware Design Considerations"', 'Kap. 3 „Connection of RESET Pin on AVR Devices"', 'https://onlinedocs.microchip.com/oxy/GUID-F626284A-58F0-4C25-A6F3-0EA5054F3E2B-en-US-6/GUID-B80B25FF-E9D7-4766-B562-DA197B8B938C.html')
const M328 = (w: string) => src('Atmel Datenblatt ATmega328P (7810D)', w, 'https://docs.arduino.cc/resources/datasheets/ATmega328P-datasheet.pdf')
const M2560 = (w: string) => src('Atmel Datenblatt ATmega640/1280/2560 (2549Q)', w, 'https://courses.grainger.illinois.edu/PHYS523/fa2024/code/Atmel_2560_datasheet.pdf')
const M32U4 = (w: string) => src('Atmel Datenblatt ATmega16U4/32U4 (7766F)', w, 'https://cdn.sparkfun.com/datasheets/Dev/Arduino/Boards/ATMega32U4.pdf')
const D21 = (w: string, g: string) => src('Microchip Datenblatt SAM D21/DA1', w, `https://onlinedocs.microchip.com/oxy/GUID-22527069-B4D6-49B9-BACC-3AF1C52EB48C-en-US-21/${g}.html`)
const CH = (w: string) => src('WCH Datenblatt CH32V003 V1.7', w, 'https://www.electrokit.com/upload/quick/97/f1/422a_41036464-tds.pdf')
const avrReset: McuSpec['reset'] = { pin: /^(RESET|NRESET)$/, name: 'RESET', rpu: [30e3, 60e3], pullMin: 4.7e3, pullMinWhy: 'Unter 4,7 kΩ kann der Programmieradapter die Leitung nicht mehr sicher nach Low ziehen.', note: 'Ein Pull-up ist eingebaut; in gestörter Umgebung empfiehlt Microchip zusätzlich einen äußeren. Für debugWIRE mindestens 10 kΩ und kein Kondensator an RESET.', src: AVRHW }
const ISP = [/^MOSI$/, /^MISO$/, /^SCK$/, /^(RESET|NRESET)$/]
const avrSupply = (s: PinSource, name = 'AVCC'): SupplyPin[] => [
  { pin: /^(VCC\d?|VCC_\d)$/, name: 'VCC', must: true, why: 'Versorgung des Controllers.', src: s },
  { pin: /^AVCC\d?$/, name, must: true, why: 'AVCC gehört immer an VCC, auch wenn der ADC nicht benutzt wird – mit ADC über einen Tiefpass.', src: s }
]

export const MCU_SPECS: McuSpec[] = [
  {
    id: 'stm32f1', name: 'STM32F1', re: /STM32F10[0-9]/,
    start: [{ pin: /^BOOT0$/, name: 'BOOT0', need: 'low', why: BOOT_WHY, openBad: true, src: AN2586('Kap. „Boot configuration", Tab. „Boot modes"') }],
    reset: nrst(AN2586('Kap. „Power supplies", Bild 5, und Datenblatt STM32F103 „NRST pin characteristics"')),
    supply: [vdd(AN2586('Kap. „Power supply schemes"'), 4.7e-6), vdda(AN2586('Kap. „Power supply schemes"'), 1e-6), vbat(AN2586('Kap. „Power supply schemes"'))],
    crystal: { pin: /^(OSC_?(IN|OUT)|PD0|PD1)$/, mhz: 8, range: [4, 16], src: { ...DS103('Tab. 22 „HSE 4-16 MHz oscillator characteristics"'), checked: '2026-12-26' } },
    prog: { name: 'SWD (PA13 SWDIO, PA14 SWCLK)', pins: SWD, src: AN2586('Kap. „Debug management"') },
    vddMax: { v: 4, src: DS103('Tab. 6 „Voltage characteristics"') }, io: io4(DS103('Tab. 6 „Voltage characteristics"')),
    pkgs: [
      { re: /LQFP-?48|QFP48|UFQFPN-?48/, pads: [48, 49], pins: list('1:VBAT 5:OSC_IN 6:OSC_OUT 7:NRST 8:VSSA 9:VDDA 23:VSS_1 24:VDD_1 34:PA13 35:VSS_2 36:VDD_2 37:PA14 44:BOOT0 47:VSS_3 48:VDD_3'), src: DS103('Tab. 5 „Pin definitions", Bild 8') },
      { re: /LQFP-?64|QFP64/, pads: [64], pins: list('1:VBAT 5:OSC_IN 6:OSC_OUT 7:NRST 12:VSSA 13:VDDA 18:VSS_4 19:VDD_4 31:VSS_1 32:VDD_1 46:PA13 47:VSS_2 48:VDD_2 49:PA14 60:BOOT0 63:VSS_3 64:VDD_3'), src: DS103('Tab. 5 „Pin definitions"') }
    ]
  },
  {
    id: 'stm32f0', name: 'STM32F0', re: /STM32F0[0-9]{2}/,
    start: [{ pin: /^BOOT0$/, name: 'BOOT0', need: 'low', why: BOOT_WHY, openBad: true, option: 'Bei STM32F04x und F09x schaltet das Options-Bit BOOT_SEL den Pin ab.', src: AN4080('Tab. 3 „Boot modes"') }],
    reset: { ...nrst(AN4080('Kap. „Reset", Stückliste (100 nF)'))! },
    supply: [vdd(AN4080('Kap. „Decoupling"'), undefined), vdda(AN4080('Kap. „Power supplies"')), vbat(AN4080('Kap. „Power supplies"'))],
    prog: { name: 'SWD (PA13 SWDIO, PA14 SWCLK)', pins: SWD, src: AN4080('Kap. „Debug management"') },
    gaps: 'Grenzspannung der Pins'
  },
  {
    id: 'stm32f3', name: 'STM32F3', re: /STM32F3[0-9]{2}/,
    start: [{ pin: /^BOOT0$/, name: 'BOOT0', need: 'low', why: BOOT_WHY, openBad: true, src: AN4206('Tab. 1 „Boot modes"') }],
    reset: { ...nrst(AN4206('Kap. „Reset", Stückliste (100 nF)'))! },
    supply: [vdd(AN4206('Kap. „Decoupling"'), undefined), vdda(AN4206('Kap. „Power supplies"')), vbat(AN4206('Kap. „Power supplies"'))],
    prog: { name: 'SWD (PA13 SWDIO, PA14 SWCLK)', pins: SWD, src: AN4206('Kap. „Debug management"') },
    gaps: 'Grenzspannung der Pins'
  },
  {
    id: 'stm32f4', name: 'STM32F4', re: /STM32F4[0-9X]{2}/,
    start: [{ pin: /^BOOT0$/, name: 'BOOT0', need: 'low', why: BOOT_WHY, openBad: true, src: AN4488('Kap. „Boot configuration"') }],
    reset: nrst(AN4488('Kap. „Reset", und Datenblatt STM32F405 „NRST pin characteristics"')),
    supply: [vdd(AN4488('Kap. „Power supply scheme"'), 4.7e-6), vdda(AN4488('Kap. „Power supply scheme"'), 1e-6), vbat(AN4488('Kap. „Power supply scheme"'))],
    core: [{ pin: /^VCAP_?\d?$/, name: 'VCAP', farad: { one: 4.7e-6, each: 2.2e-6 }, volt: 1.2, bypass: /^BYPASS_?REG$/, why: 'Am Ausgang des eingebauten 1,2-V-Reglers müssen 2 × 2,2 µF sitzen, bei nur einem VCAP-Pin 1 × 4,7 µF. Ohne sie startet der Kern nicht oder stürzt ab.', src: AN4488('Kap. „Power supply scheme"') }],
    prog: { name: 'SWD (PA13 SWDIO, PA14 SWCLK)', pins: SWD, src: AN4488('Kap. „Debug management"') },
    vddMax: { v: 4, src: DS405('Tab. 11 „Voltage characteristics"') }, io: io4(DS405('Tab. 11 „Voltage characteristics"')),
    pkgs: [
      // F401, F411 und F446 haben im selben Gehäuse VCAP_1 an Pin 30 und VSS an 31 und 47
      { re: /LQFP-?64|QFP64/, chip: /STM32F4(0[57X]|1[57])/, pads: [64], pins: list('1:VBAT 5:PH0 6:PH1 7:NRST 12:VSSA 13:VDDA 18:VSS 19:VDD 31:VCAP_1 32:VDD 46:PA13 47:VCAP_2 48:VDD 49:PA14 60:BOOT0 63:VSS 64:VDD'), src: DS405('Tab. 7 „Pin and ball definitions", gilt für STM32F405') },
      { re: /LQFP-?64|QFP64/, chip: /STM32F4(0[1]|1[0-3]|23|46)/, pads: [64], pins: list('1:VBAT 5:PH0 6:PH1 7:NRST 12:VSSA 13:VDDA 18:VSS 19:VDD 30:VCAP_1 31:VSS 32:VDD 46:PA13 47:VSS 48:VDD 49:PA14 60:BOOT0 63:VSS 64:VDD'), src: src('ST Datenblätter STM32F401xD/E, F411xC/E, F446xC/E', '„Pin definitions", LQFP64', `${ST}datasheet/stm32f401re.pdf`) }
    ]
  },
  {
    id: 'stm32g0', name: 'STM32G0', re: /STM32G0[0-9A-F]{2}/,
    start: [],
    // Bibliotheken nennen den Pin oft nur nach seinem GPIO (PF2); ab Werk ist er der Reset
    reset: { ...nrst(AN5096('Kap. „Reset", und Datenblatt STM32G031 „NRST pin characteristics"'))!, pin: /^(NRST|PF2)$/, name: 'NRST (PF2)', note: `${NRST_NOTE} ${NRST_GPIO}` },
    supply: [{ ...vdd(AN5096('Kap. „Decoupling"'), undefined), pin: /^(VDD|VDDA|VDDIO\d?)$/, name: 'VDD/VDDA' }, vbat(AN5096('Kap. „Power supplies"'))],
    prog: { name: 'SWD (PA13 SWDIO, PA14 SWCLK/BOOT0)', pins: SWD, src: DS031('Tab. 12 „Pin assignment and description"') },
    vddMax: { v: 4, src: DS031('Tab. 18 „Voltage characteristics"') }, io: io4(DS031('Tab. 18 „Voltage characteristics"')),
    pkgs: [{ re: /UFQFPN-?28/, pads: [28, 29], pins: list('3:VDD/VDDA 4:VSS/VSSA 5:PF2-NRST 20:PA13 21:PA14-BOOT0'), src: DS031('Tab. 12 „Pin assignment and description", Bild 6') }]
  },
  {
    id: 'stm32g4', name: 'STM32G4', re: /STM32G4[0-9A-F]{2}/,
    start: [{ pin: /^(BOOT0|PB8)$/, name: 'PB8/BOOT0', need: 'low', why: `${BOOT_WHY} PB8 ist zugleich I²C-Leitung: Ein I²C-Pull-up an PB8 führt beim Start in den Bootloader.`, openBad: true, option: 'Das Options-Bit nSWBOOT0 kann den Pin abschalten.', src: AN5093('Tab. 5 „Boot modes"') }],
    // Datenblatt STM32G431 (DS12589 Rev 6), Tab. 12: „PG10-NRST". Manche Bibliotheken nennen den Pin nur PG10
    reset: { ...nrst(AN5093('Kap. „Reset" (100 nF, zum Stromsparen bis 10 nF)'))!, pin: /^(NRST|PG10)$/, name: 'NRST (PG10)', note: `${NRST_NOTE} ${NRST_GPIO}` },
    supply: [vdd(AN5093('Kap. „Decoupling"'), undefined), vdda(AN5093('Kap. „Decoupling"')), vbat(AN5093('Kap. „Power supplies"'))],
    prog: { name: 'SWD (PA13 SWDIO, PA14 SWCLK)', pins: SWD, src: AN5093('Kap. „Debug management"') },
    gaps: 'Grenzspannung der Pins'
  },
  {
    id: 'stm32l4', name: 'STM32L4', re: /STM32L4[0-9A-S+]{2}/,
    start: [{ pin: /^(BOOT0|PH3)$/, name: 'BOOT0', need: 'low', why: BOOT_WHY, openBad: true, option: 'Bei Typen mit PH3/BOOT0 (z. B. L41x bis L46x, L49x, L4+) kann ein Options-Bit den Pin abschalten.', src: AN4555('Kap. „Boot configuration" und Pinliste') }],
    reset: { ...nrst(AN4555('Kap. „Reset" (100 nF, zum Stromsparen bis 10 nF)'))! },
    supply: [vdd(AN4555('Kap. „Power supply scheme"'), undefined), vdda(AN4555('Kap. „Power supply scheme"')), vbat(AN4555('Kap. „Power supply scheme"'))],
    prog: { name: 'SWD (PA13 SWDIO, PA14 SWCLK)', pins: SWD, src: AN4555('Kap. „Debug management"') },
    gaps: 'Grenzspannung der Pins'
  },
  {
    id: 'stm32h7', name: 'STM32H74x/H75x', re: /STM32H7[45][0-9]/,
    start: [{ pin: /^BOOT0?$/, name: 'BOOT0', need: 'low', why: 'Der BOOT-Pin wählt beim Reset zwischen zwei Startadressen aus den Options-Bytes. In der üblichen Einstellung startet Low das eigene Programm, High den Bootloader.', openBad: true, option: 'Die Startadressen lassen sich in den Options-Bytes ändern.', src: AN4938('Kap. 5.2 „Boot pin connection"') }],
    reset: { ...nrst(AN4938('Kap. „Reset"'))! },
    supply: [vdd(AN4938('Kap. „Power supplies"'), 4.7e-6), vdda(AN4938('Kap. „Power supplies"'), 1e-6), vbat(AN4938('Kap. „Power supplies"'))],
    core: [{ pin: /^VCAP_?[12]?$/, name: 'VCAP', farad: { one: 2.2e-6, each: 2.2e-6 }, volt: 1.2, why: 'Mit eingeschaltetem LDO braucht jeder VCAP-Pin 2,2 µF mit kleinem ESR (unter 100 mΩ).', src: AN4938('Kap. „Power supplies"') }],
    prog: { name: 'SWD (PA13 SWDIO, PA14 SWCLK)', pins: SWD, src: AN4938('Kap. „Debug management"') },
    gaps: 'Grenzspannung der Pins'
  },
  {
    id: 'rp2040', name: 'RP2040', re: /RP2040/,
    start: [{ pin: /^QSPI_?(SS|CS)(_?N)?$/, name: 'QSPI_SS', need: 'high', why: SS_WHY, src: RP2040('Kap. 2.2 „Flash storage"') }],
    bootSel: { pin: /^QSPI_?(SS|CS)(_?N)?$/, ohm: 1000, src: RP2040('Kap. 2.2 „Flash storage"') },
    supply: [
      { pin: /^IOVDD$/, name: 'IOVDD', must: true, farad: 100e-9, why: 'Je Versorgungspin 100 nF; nur die nebeneinander liegenden Pins 48 und 49 teilen sich einen.', src: RP2040('Kap. 2.1.2 „Decoupling capacitors"') },
      { pin: /^USB_?(VDD|IOVDD)$/, name: 'USB_VDD', must: true, farad: 100e-9, why: 'Versorgung des USB-Teils.', src: RP2040('Kap. 2.1.2 „Decoupling capacitors"') },
      { pin: /^ADC_?AVDD$/, name: 'ADC_AVDD', must: true, why: 'Analogversorgung.', src: RP2040('Kap. 2.1.2 „Decoupling capacitors"') },
      { pin: /^VREG_?V?IN$/, name: 'VREG_VIN', must: true, extra: 1e-6, why: 'Der eingebaute Regler braucht 1 µF am Eingang.', src: RP2040('Kap. 2.1.3 „Internal voltage regulator"') },
      { pin: /^DVDD$/, name: 'DVDD', must: true, core: { nom: 1.1, max: 1.16, src: { ...RP2040DS, where: 'Kap. 5.6 „Power Supplies", Tab. 655', checked: '2026-12-30' } }, why: 'Kernspannung 1,1 V, kommt vom Ausgang des eingebauten Reglers (VREG_VOUT).', src: RP2040('Kap. 2.1.3 „Internal voltage regulator"') }
    ],
    core: [{ pin: /^VREG_?V?OUT$/, name: 'VREG_VOUT', farad: { one: 1e-6, each: 1e-6 }, volt: 1.1, why: 'Der eingebaute 1,1-V-Regler braucht 1 µF am Ausgang.', src: RP2040('Kap. 2.1.3 „Internal voltage regulator"') }],
    crystal: { pin: /^(XIN|XOUT)$/, mhz: 12, load: '15 pF je Seite, 1 kΩ in der XOUT-Leitung (für den dort genannten Quarz)', src: RP2040('Kap. 2.3 „Crystal oscillator"') },
    usb: { pin: /^USB_?D[PM+-]$/, ohm: 27, src: RP2040('Kap. 2.4.1 „USB"') },
    prog: { name: 'SWD (SWDIO, SWCLK) oder USB über BOOTSEL', pins: [/^(SWDIO|SWD)$/, /^SWCLK$/], src: RP2040('Schaltplan im Anhang') },
    vddMax: { v: 3.63, src: RP2040DS }, io: { over: 0.5, src: RP2040DS },
    gaps: 'Beschaltung von RUN'
  },
  {
    id: 'rp2350', name: 'RP2350', re: /RP235[04]/,
    start: [{ pin: /^QSPI_?(SS|CS)(_?N)?$/, name: 'QSPI_SS', need: 'high', why: SS_WHY, src: RP2350('Kap. 3.1 „Primary flash"') }],
    bootSel: { pin: /^QSPI_?(SS|CS)(_?N)?$/, ohm: 1000, src: RP2350('Kap. 3.1 „Primary flash"') },
    supply: [
      { pin: /^IOVDD$/, name: 'IOVDD', must: true, farad: 100e-9, why: 'Je Versorgungspin 100 nF; nur zwei nebeneinander liegende Pins teilen sich einen.', src: RP2350('Kap. 2.2.1 „Decoupling capacitors"') },
      { pin: /^VREG_?VIN$/, name: 'VREG_VIN', must: true, extra: 4.7e-6, why: 'Eingang des eingebauten Schaltreglers, 4,7 µF.', src: RP2350('Kap. 2.1 „New on-chip voltage regulator"') },
      { pin: /^VREG_?AVDD$/, name: 'VREG_AVDD', must: true, extra: 4.7e-6, why: 'Empfindliche Analogversorgung des Reglers: über 33 Ω mit 4,7 µF filtern.', src: RP2350('Kap. 2.1 „New on-chip voltage regulator"') },
      { pin: /^DVDD$/, name: 'DVDD', must: true, extra: 4.7e-6, core: { nom: 1.1, max: 1.16, src: { ...RP2350DS, checked: '2026-12-30' } }, why: 'Kernspannung 1,1 V; am Reglerausgang hinter der Spule (3,3 µH) 4,7 µF.', src: RP2350('Kap. 2.1 „New on-chip voltage regulator"') }
    ],
    crystal: { pin: /^(XIN|XOUT)$/, mhz: 12, src: RP2350('Kap. 4.1 „Recommended crystal"') },
    prog: { name: 'SWD (SWDIO, SWCLK) oder USB über BOOTSEL', pins: [/^(SWDIO|SWD)$/, /^SWCLK$/], src: RP2350('Kap. 5.3 „Debug connector"') },
    gaps: 'Grenzspannung der Pins'
  },
  ...(['832', '840'] as const).map((t): McuSpec => {
    const pin = NRF(t, 'pin', t === '832' ? 'Tab. 1 „QFN48 pin assignments"' : 'Tab. 1 „aQFN73 ball assignments"'), abs = NRF(t, 'abs_max_ratings', '„Absolute maximum ratings"')
    return {
      id: `nrf52${t}`, name: `nRF52${t}`, re: new RegExp(`NRF52${t}`), start: [],
      reset: { pin: /^(NRESET|RESET)$/, name: 'nRESET', note: `${t === '832' ? 'P0.21' : 'P0.18'} ist ein normaler GPIO und wird erst durch die Einstellung im Chip zum Reset-Pin.`, src: pin },
      supply: [{ pin: /^VDD(_?\d+)?$/, name: 'VDD', must: true, why: 'Versorgung.', src: pin }, ...(t === '840' ? [{ pin: /^VDDH$/, name: 'VDDH', must: true, why: 'Hochvolteingang; ohne Hochvoltbetrieb an VDD legen.', src: pin }] : [])],
      core: [
        { pin: /^DEC[1-4]$/, name: 'DEC1 bis DEC4', volt: 1.3, why: 'Die DEC-Pins sind Anschlüsse der eingebauten Regler und brauchen je einen Kondensator nach Masse. Die Werte stehen in der Referenzschaltung des Gehäuses.', src: pin },
        ...(t === '840' ? [{ pin: /^DECUSB$/, name: 'DECUSB', farad: { one: 4.7e-6, each: 4.7e-6 }, volt: 3.3, why: 'Ausgang des eingebauten USB-Reglers, 4,7 µF.', src: src('Nordic nWP-030, „nRF52840 decoupling", und nRF52840 Product Specification', '„Reference circuitry", Stückliste (C20)', 'https://docs.nordicsemi.com/r/bundle/nwp_030/page/wp/nwp_030/nrf52840_decoupling.html') }] : [])
      ],
      crystal: { pin: /^XC[12]$/, mhz: 32, ...(t === '832' ? { load: '12 pF je Seite in der Referenzschaltung' } : {}), src: pin },
      prog: { name: 'SWD (SWDIO, SWDCLK)', pins: [/^SWDIO$/, /^SWDCLK$/], src: pin },
      vddMax: { v: 3.9, src: abs }, io: { over: 0.3, src: abs }
    }
  }),
  {
    id: 'atmega328', name: 'ATmega328P', re: /ATMEGA328/, start: [], reset: avrReset, supply: avrSupply(M328('Kap. 1.1 „Pin Descriptions"')),
    prog: { name: 'ISP (MOSI, MISO, SCK, RESET)', pins: ISP, src: M328('Kap. „Serial Downloading"') },
    vddMax: { v: 6, src: M328('„Absolute Maximum Ratings"') }, io: { over: 0.5, src: M328('„Absolute Maximum Ratings"') },
    pkgs: [{ re: /QFP-?32|TQFP|MLF|QFN-?32/, chip: /ATMEGA328(?!PB)/, /* 328PB: Pin 3 und 6 sind PE0 und PE1 */ pads: [32, 33], pins: list('3:GND 4:VCC 5:GND 6:VCC 7:PB6/XTAL1 8:PB7/XTAL2 15:PB3/MOSI 16:PB4/MISO 17:PB5/SCK 18:AVCC 20:AREF 21:GND 29:PC6/RESET'), src: M328('Kap. 1 „Pin Configurations" (TQFP/MLF 32)') }]
  },
  {
    id: 'atmega2560', name: 'ATmega640/1280/2560', re: /ATMEGA(640|1280|1281|2560|2561)/, start: [], reset: avrReset, supply: avrSupply(M2560('Kap. „Pin Descriptions"')),
    prog: { name: 'ISP (PDI, PDO, SCK, RESET)', pins: [/^PDI$/, /^PDO$/, /^SCK$/, /^(RESET|NRESET)$/], src: M2560('Kap. „Serial Downloading"') },
    vddMax: { v: 6, src: M2560('Kap. 31 „Absolute Maximum Ratings"') }, io: { over: 0.5, src: M2560('Kap. 31 „Absolute Maximum Ratings"') }
  },
  {
    id: 'atmega32u4', name: 'ATmega16U4/32U4', re: /ATMEGA(16|32)U4/, start: [], reset: { ...avrReset!, note: `${avrReset!.note} HWB (PE2) startet nur dann den USB-Bootloader, wenn die Fuse HWBE gesetzt ist und der Pin beim Reset Low ist.` },
    supply: [...avrSupply(M32U4('Kap. 2.2 „Pin Descriptions"')), { pin: /^UVCC$/, name: 'UVCC', must: true, why: 'Eingang des USB-Reglers.', src: M32U4('Kap. 2.2.11') }],
    core: [{ pin: /^UCAP$/, name: 'UCAP', farad: { one: 1e-6, each: 1e-6 }, volt: 3.3, why: 'Ausgang des USB-Reglers, 1 µF (± 10 %).', src: M32U4('Kap. 2.2.12 und USB-Kapitel') }],
    prog: { name: 'ISP (MOSI, MISO, SCK, RESET) oder USB', pins: ISP, src: M32U4('Kap. „Serial Downloading"') },
    gaps: 'Grenzspannung der Pins',
    pkgs: [{ re: /QFP-?44|QFN-?44|TQFP/, pads: [44, 45], pins: list('2:UVCC 3:D- 4:D+ 5:UGND 6:UCAP 7:VBUS 9:PB1/SCK 10:PB2/MOSI 11:PB3/MISO 13:RESET 14:VCC 15:GND 16:XTAL2 17:XTAL1 23:GND 24:AVCC 33:PE2/HWB 34:VCC 35:GND 43:GND 44:AVCC'), src: M32U4('Kap. 1 „Pin Configurations"') }]
  },
  {
    id: 'ch32v003', name: 'CH32V003', re: /CH32V003/, start: [],
    reset: { pin: /^NRST$/, name: 'NRST (PD7)', rpu: [35e3, 55e3], note: 'Ein Pull-up ist eingebaut.', src: CH('Tab. 3-19 „External reset pin characteristics"') },
    supply: [{ pin: /^VDD$/, name: 'VDD', must: true, farad: 100e-9, why: '0,1 µF zwischen VDD und VSS.', src: CH('Bild 3-1 „Typical circuit for conventional power supply"') }],
    prog: { name: 'SWIO (PD1, eine Leitung)', pins: [/^(PD1|SWIO)$/], src: CH('Tab. 2-1 „Pin definitions"') },
    vddMax: { v: 5.5, src: CH('Tab. 3-1 „Absolute maximum ratings"') },
    io: { over: 0.3, ft: { pin: /^PC[1256]$/, max: 5.5, text: 'Als 5-V-fest (FT) sind nur einzelne Pins gekennzeichnet, darunter PC1, PC2, PC5 und PC6.' }, src: CH('Tab. 2-1 und Tab. 3-1') }
  },
  {
    id: 'samd21', name: 'SAM D21', re: /(AT)?SAMD21/, start: [],
    reset: { pin: /^(RESET|NRESET|RESETN|RST)$/, name: 'RESET', note: 'Ein Pull-up ist eingebaut, ein äußerer ist möglich.', src: D21('Kap. 45.4 „External Reset Circuit", Tab. 45-3', 'GUID-54B86B82-A362-402F-8C01-E51FE895FAAC') },
    pullups: [{ pin: /^(SWCLK|PA30)$/, name: 'SWCLK (PA30)', ohm: 1000, why: 'Microchip nennt den Pull-up an SWCLK „kritisch für zuverlässigen Betrieb": Störungen auf der offenen Leitung können den Chip beim Start in den Debugger-Modus schicken.', src: D21('Kap. 45.7 „Programming and Debug Ports", Tab. 45-8', 'GUID-2CC34F12-9BEE-4C34-AC8C-F4EBA4C934C9') }],
    supply: [
      { pin: /^(VDDIO\d?|VDDIN)$/, name: 'VDDIO/VDDIN', must: true, farad: 100e-9, why: 'Je Pin 100 nF, dazu 10 µF.', src: D21('Kap. 45.2.1 „Power Supply Connections", Tab. 45-1', 'GUID-74EC8507-643E-46DF-BD95-B6F216114DC5') },
      { pin: /^VDDANA$/, name: 'VDDANA', must: true, why: 'Analogversorgung, 100 nF und 10 µF, Ferrit gegen Störungen von VDD.', src: D21('Kap. 45.2.1 „Power Supply Connections", Tab. 45-1', 'GUID-74EC8507-643E-46DF-BD95-B6F216114DC5') }
    ],
    core: [{ pin: /^VDDCORE$/, name: 'VDDCORE', farad: { one: 1e-6, each: 1e-6 }, volt: 1.2, why: 'Ausgang des eingebauten Kernreglers, 1 µF. Mit weniger bricht die Kernspannung ein.', src: D21('Kap. 45.2.1, Tab. 45-1', 'GUID-74EC8507-643E-46DF-BD95-B6F216114DC5') }],
    prog: { name: 'SWD (PA31 SWDIO, PA30 SWCLK)', pins: [/^(PA31|SWDIO)$/, /^(PA30|SWCLK)$/], src: D21('Kap. 45.7', 'GUID-2CC34F12-9BEE-4C34-AC8C-F4EBA4C934C9') },
    gaps: 'Grenzspannung der Pins'
  }
]

const mcuText = (f: Footprint) => `${f.value} ${f.props.LibRef ?? ''} ${mpnOf(f.props)}`.toUpperCase()
/** Controller mit Startpin-Daten; undefined = kein Controller oder keine Daten (siehe isKnownMcuName) */
export function mcuSpec(f: Footprint): McuSpec | undefined { const t = mcuText(f); return MCU_SPECS.find(m => m.re.test(t) && !m.not?.test(t)) }
/** Name eines Controllers, für den es (noch) keine Daten gibt – muss als „nicht geprüft" gemeldet werden. ESP32 behandelt review/esp32.ts. */
export const isMcuName = (f: Footprint) => /STM32|STM8[SL]|NRF5\d|NRF9\d|RP2\d{3}|ATMEGA|ATTINY|ATXMEGA|AVR\d\d[A-Z]{2}|CH32|CH5\d\d|(AT)?SAM[CDELGRSV]\d\d|GD32|AT32F|PIC(1\d|2\d|32)|DSPIC|MSPM0|MSP430|LPC\d{3,4}|MIMXRT|MK\d\dD|EFM32|EFR32|PY32|HC32|STC\d/.test(mcuText(f))
/** Teile eines Pinnamens: „PA14-BOOT0" → PA14, BOOT0; „~{RESET}/PC6" → RESET, PC6 */
export const pinParts = (name: string) => { const n = name.toUpperCase().replace(/~\{?|[{}\s]/g, ''); return [...new Set([n, ...n.split(/[/(),]/), ...n.split(/[/(),-]/)])].filter(Boolean) }
export const pinIs = (name: string, re: RegExp) => pinParts(name).some(x => re.test(x))

/** Quarzfrequenz der ESP32-Chips ohne Modul und Pins dafür */
export const ESP_XTAL = (chip: EspChip): { mhz: number; src: string } | undefined => {
  if (chip === 'esp32c2') return undefined   // nicht nachgelesen
  if (chip === 'esp32p4') return undefined
  return { mhz: chip === 'esp32h2' ? 32 : 40, src: srcText(src(`Espressif „${ESP_RULES[chip].name} Hardware Design Guidelines"`, 'Schematic Checklist, „External Crystal Clock Source (Compulsory)"', `https://docs.espressif.com/projects/esp-hardware-design-guidelines/en/latest/${chip}/schematic-checklist.html`)) }
}

// ---------------------------------------------------------------- ESP32: Startpins, Flash-Pins, Modultabellen (Regeln in review/esp32.ts)
export type EspChip = 'esp32' | 'esp32s3' | 'esp32s2' | 'esp32c3' | 'esp32c6' | 'esp32c2' | 'esp32h2' | 'esp32p4'
export const espText = (f: Footprint) => `${f.value} ${f.lib} ${f.props.LibRef ?? ''} ${mpnOf(f.props)}`.toUpperCase()
/** ESP32-Varianten, für die keine Pinregeln hinterlegt sind */
export const ESP_NO_RULES = /ESP32-?(C5|C61|H4)/
/** Chipfamilie aus Wert, Footprint oder Bestellnummer; undefined = kein ESP32 oder eine Variante ohne Regeln. */
export function espChip(f: Footprint): EspChip | undefined {
  const t = espText(f)
  if (ESP_NO_RULES.test(t)) return undefined
  if (/ESP32-?C2|ESP8684/.test(t)) return 'esp32c2'
  if (/ESP8685/.test(t)) return 'esp32c3'
  if (/ESP-?WROOM-?32|ESP-?WROVER/.test(t)) return 'esp32'   // älterer Name des ESP32-WROOM-32
  if (!/ESP32/.test(t)) return undefined
  if (/ESP32-?S3/.test(t)) return 'esp32s3'
  if (/ESP32-?S2/.test(t)) return 'esp32s2'
  if (/ESP32-?C3/.test(t)) return 'esp32c3'
  if (/ESP32-?C6/.test(t)) return 'esp32c6'
  if (/ESP32-?H2/.test(t)) return 'esp32h2'
  if (/ESP32-?P4/.test(t)) return 'esp32p4'
  return 'esp32'
}

// Pad-Nummer → Pinname der Module (aus den KiCad-Symbolen, identisch zum Moduldatenblatt)
const WROOM32 = 'GND VDD EN SENSOR_VP SENSOR_VN IO34 IO35 IO32 IO33 IO25 IO26 IO27 IO14 IO12 GND IO13 SD2 SD3 CMD CLK SD0 SD1 IO15 IO2 IO0 IO4 IO16 IO17 IO5 IO18 IO19 NC IO21 RXD0 TXD0 IO22 IO23 GND GND'.split(' ')
const S3WROOM1 = 'GND 3V3 EN IO4 IO5 IO6 IO7 IO15 IO16 IO17 IO18 IO8 IO19 IO20 IO3 IO46 IO9 IO10 IO11 IO12 IO13 IO14 IO21 IO47 IO48 IO45 IO0 IO35 IO36 IO37 IO38 IO39 IO40 IO41 IO42 RXD0 TXD0 IO2 IO1 GND GND'.split(' ')
const C3WROOM02 = '3V3 EN IO4 IO5 IO6 IO7 IO8 IO9 GND IO10 IO20 IO21 IO18 IO19 IO3 IO2 IO1 IO0 GND'.split(' ')
const gnd = (n: number) => Array(n).fill('GND') as string[]
const C3MINI1 = [...'GND GND 3V3 NC IO2 IO3 NC EN NC NC GND IO0 IO1 GND NC IO10 NC IO4 IO5 IO6 IO7 IO8 IO9 NC NC IO18 IO19 NC NC RXD0 TXD0 NC NC NC NC'.split(' '), ...gnd(18)]
const S3MINI1 = [...'GND GND 3V3 IO0 IO1 IO2 IO3 IO4 IO5 IO6 IO7 IO8 IO9 IO10 IO11 IO12 IO13 IO14 IO15 IO16 IO17 IO18 IO19 IO20 IO21 IO26 IO47 IO33 IO34 IO48 IO35 IO36 IO37 IO38 IO39 IO40 IO41 IO42 TXD0 RXD0 IO45 GND GND IO46 EN'.split(' '), ...gnd(20)]
const C6MINI1 = [...'GND GND 3V3 NC IO2 IO3 NC EN IO4 IO5 GND IO0 IO1 GND IO6 IO7 IO12 IO13 IO14 IO15 NC IO8 IO9 IO18 IO19 IO20 IO21 IO22 IO23 RXD0 TXD0 NC NC NC NC'.split(' '), ...gnd(18)]
const C6WROOM1 = [...'GND 3V3 EN IO4 IO5 IO6 IO7 IO0 IO1 IO8 IO10 IO11 IO12 IO13 IO9 IO18 IO19 IO20 IO21 IO22 IO23 NC IO15 RXD0 TXD0 IO3 IO2 GND'.split(' '), 'GND']
export function moduleTable(f: Footprint): string[] | undefined {
  const t = espText(f)
  if (/ESP(32)?-WROOM-32|ESP(32)?-WROVER(?!-?S)/.test(t)) return WROOM32
  if (/ESP32-S3-WROOM-1/.test(t)) return S3WROOM1
  if (/ESP32-C3-WROOM-02/.test(t)) return C3WROOM02
  if (/ESP32-C3-MINI-1/.test(t)) return C3MINI1
  if (/ESP32-S3-MINI-1/.test(t)) return S3MINI1
  if (/ESP32-C6-WROOM-1/.test(t)) return C6WROOM1
  if (/ESP32-C6-MINI-1/.test(t)) return C6MINI1
  return undefined
}

export interface EspRules {
  name: string
  /** Strapping-Pins: Pegel beim Einschalten; bad = was nicht passieren darf */
  strap: Record<number, { need: 'low' | 'high' | 'any'; why: string; pullupBad?: boolean; pulldownBad?: boolean; /** Der Chip startet trotzdem, es ändert sich nur eine Nebenfunktion */ mild?: boolean }>
  flash: number[]
  inputOnly: number[]
  adc2: number[]
  usb?: [number, number]
  uart: [number, number]
  src: string
}
export const ESP_RULES: Record<EspChip, EspRules> = {
  esp32: {
    name: 'ESP32',
    strap: {
      0: { need: 'high', why: 'GPIO0 low beim Start = Download-Modus (Programmieren). Taster nach GND ist üblich, ein fester Pull-down verhindert den normalen Start.', pulldownBad: true },
      2: { need: 'low', why: 'GPIO2 muss zum Programmieren low oder offen sein. Ein Pull-up verhindert den Download-Modus.', pullupBad: true },
      5: { need: 'high', why: 'GPIO5 legt das SDIO-Timing fest; nach GND gezogen ändert es das Startverhalten.', pulldownBad: true, mild: true },
      12: { need: 'low', why: 'GPIO12 (MTDI) high beim Start schaltet die Flash-Spannung auf 1,8 V – das Modul mit 3,3-V-Flash startet dann nicht (Brownout/Bootschleife). Kein Pull-up, keine Last nach Plus.', pullupBad: true },
      15: { need: 'high', why: 'GPIO15 (MTDO) low beim Start schaltet die Startmeldungen auf UART0 ab und ändert das SDIO-Timing.', pulldownBad: true, mild: true }
    },
    flash: [6, 7, 8, 9, 10, 11], inputOnly: [34, 35, 36, 37, 38, 39], adc2: [0, 2, 4, 12, 13, 14, 15, 25, 26, 27], uart: [1, 3],
    src: 'Espressif ESP32 Datenblatt, Kap. 2.4 „Strapping Pins" und Tabelle „Pin Overview"; ESP32-WROOM-32E Datenblatt'
  },
  esp32s3: {
    name: 'ESP32-S3',
    strap: {
      0: { need: 'high', why: 'GPIO0 low beim Start = Download-Modus.', pulldownBad: true },
      3: { need: 'any', why: 'GPIO3 wählt die JTAG-Quelle (nur relevant, wenn die eFuse dafür gesetzt ist).' },
      45: { need: 'low', why: 'GPIO45 high beim Start schaltet VDD_SPI auf 1,8 V – Module mit 3,3-V-Flash/PSRAM starten dann nicht.', pullupBad: true },
      46: { need: 'low', why: 'GPIO46 muss für den Download-Modus low sein; ein Pull-up verhindert das Programmieren über UART.', pullupBad: true }
    },
    flash: [26, 27, 28, 29, 30, 31, 32], inputOnly: [], adc2: [11, 12, 13, 14, 15, 16, 17, 18, 19, 20], usb: [19, 20], uart: [43, 44],
    src: 'Espressif ESP32-S3 Datenblatt, Kap. 3.3 „Strapping Pins" und „Pin Overview"; ESP32-S3-WROOM-1 Datenblatt'
  },
  esp32s2: {
    name: 'ESP32-S2',
    strap: {
      0: { need: 'high', why: 'GPIO0 low beim Start = Download-Modus.', pulldownBad: true },
      45: { need: 'low', why: 'GPIO45 high beim Start schaltet VDD_SPI auf 1,8 V.', pullupBad: true },
      46: { need: 'low', why: 'GPIO46 muss für den Download-Modus low sein.', pullupBad: true }
    },
    flash: [26, 27, 28, 29, 30, 31, 32], inputOnly: [46], adc2: [11, 12, 13, 14, 15, 16, 17, 18, 19, 20], usb: [19, 20], uart: [43, 44],
    src: 'Espressif ESP32-S2 Datenblatt, Kap. „Strapping Pins"'
  },
  esp32c3: {
    name: 'ESP32-C3',
    strap: {
      2: { need: 'high', why: 'GPIO2 muss beim Start high sein (SPI-Boot und Download-Modus).', pulldownBad: true },
      8: { need: 'high', why: 'GPIO8 muss für den Download-Modus high sein; eine LED oder ein Pull-down nach GND verhindert das Programmieren.', pulldownBad: true },
      9: { need: 'high', why: 'GPIO9 low beim Start = Download-Modus (BOOT-Taster). Ein fester Pull-down verhindert den normalen Start.', pulldownBad: true }
    },
    flash: [12, 13, 14, 15, 16, 17], inputOnly: [], adc2: [5], usb: [18, 19], uart: [21, 20],
    src: 'Espressif ESP32-C3 Datenblatt, Kap. 3.3 „Strapping Pins"; ESP32-C3-WROOM-02 Datenblatt'
  },
  esp32c6: {
    name: 'ESP32-C6',
    strap: {
      4: { need: 'any', why: 'GPIO4 (MTMS) wählt mit GPIO5 die Taktflanken, wenn der Chip selbst als SDIO-Karte arbeitet. Für den normalen Start ist der Pegel egal.' },
      5: { need: 'any', why: 'GPIO5 (MTDI) wählt mit GPIO4 die Taktflanken, wenn der Chip selbst als SDIO-Karte arbeitet. Für den normalen Start ist der Pegel egal.' },
      8: { need: 'high', why: 'GPIO8 muss für den Download-Modus high sein.', pulldownBad: true },
      9: { need: 'high', why: 'GPIO9 low beim Start = Download-Modus (BOOT-Taster).', pulldownBad: true },
      15: { need: 'any', why: 'GPIO15 wählt die JTAG-Quelle.' }
    },
    flash: [24, 25, 26, 27, 28, 29, 30], inputOnly: [], adc2: [], usb: [12, 13], uart: [16, 17],
    src: 'Espressif ESP32-C6 Datenblatt v1.6, Kap. 3 „Boot Configurations", Tab. 3-1, 3-3 und 3-4'
  },
  esp32c2: {
    name: 'ESP32-C2',
    strap: {
      8: { need: 'high', why: 'GPIO8 muss für den Download-Modus high sein und hat keinen internen Pull-up.', pulldownBad: true },
      9: { need: 'high', why: 'GPIO9 low beim Start = Download-Modus (BOOT-Taster). Ein fester Pull-down verhindert den normalen Start.', pulldownBad: true }
    },
    flash: [], inputOnly: [], adc2: [], uart: [20, 19],   // Flash steckt im Chip, seine Anschlüsse sind nicht herausgeführt
    src: 'Espressif ESP8684 (ESP32-C2) Datenblatt, Kap. 3 „Boot Configurations", Tab. 10 und 12'
  },
  esp32h2: {
    name: 'ESP32-H2',
    strap: {
      8: { need: 'high', why: 'GPIO8 muss für den Download-Modus high sein und hat keinen internen Pull-up.', pulldownBad: true },
      9: { need: 'high', why: 'GPIO9 low beim Start = Download-Modus (BOOT-Taster). Ein fester Pull-down verhindert den normalen Start.', pulldownBad: true },
      25: { need: 'any', why: 'GPIO25 wählt die JTAG-Quelle.' }
    },
    flash: [], inputOnly: [], adc2: [], usb: [26, 27], uart: [24, 23],
    src: 'Espressif ESP32-H2 Datenblatt, Kap. 3 „Boot Configurations", Tab. 3-1 und 3-3'
  },
  esp32p4: {
    name: 'ESP32-P4',
    strap: {
      34: { need: 'any', why: 'GPIO34 wählt die JTAG-Quelle (nur relevant, wenn die eFuse dafür gesetzt ist).' },
      35: { need: 'high', why: 'GPIO35 low beim Start = Download-Modus (BOOT-Taster). Ein fester Pull-down verhindert den normalen Start.', pulldownBad: true },
      36: { need: 'high', why: 'GPIO36 muss für den Download-Modus high sein; ein Pull-down verhindert das Programmieren.', pulldownBad: true }
    },
    flash: [], inputOnly: [], adc2: [], usb: [24, 25], uart: [37, 38],   // eigene Flash-Anschlüsse, keine GPIOs
    src: 'Espressif ESP32-P4 Datenblatt (Vorabversion v0.7), Kap. 3 „Boot Configurations", Tab. 3-1 und 3-3'
  }
}
