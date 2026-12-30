// RP2040 und STM32G431 als einzelne Chips, ESP32-C6 als Modul: Grundbeschaltung für den Baukasten. Die Pinregeln stehen in controllers.ts.
import type { BlockPart, CircuitBlock } from '../schematic/blocks'

const R6 = 'Resistor_SMD:R_0603_1608Metric', R4 = 'Resistor_SMD:R_0402_1005Metric', C4 = 'Capacitor_SMD:C_0402_1005Metric', C6 = 'Capacitor_SMD:C_0603_1608Metric', C8 = 'Capacitor_SMD:C_0805_2012Metric'
type XY = [number, number]; type Pos = [number, number, number]
const part = (symbol: string, fp: string) => (key: string, value: string, lcsc: string, at: XY, board: Pos): BlockPart => ({ key, symbol, value, footprint: fp, lcsc, at, board })
const r6 = part('Device:R', R6), r4 = part('Device:R', R4), c4 = part('Device:C', C4), c6 = part('Device:C', C6), c8 = part('Device:C', C8)
const n100 = (key: string, at: XY, board: Pos) => c4(key, '100n', 'C1525', at, board)
const button = (key: string, value: string, at: XY, board: Pos): BlockPart => ({ key, symbol: 'Switch:SW_Push', value, footprint: 'Button_Switch_SMD:SW_SPST_B3U-1000P', lcsc: 'C231329', at, board })
const crystal = (value: string, lcsc: string, at: XY, board: Pos): BlockPart => ({ key: 'Y', symbol: 'Device:Crystal_GND24', value, footprint: 'Crystal:Crystal_SMD_3225-4Pin_3.2x2.5mm', lcsc, at, board })

/**
 * Raspberry Pi „Hardware design with RP2040" (RP-008279, Ausgabe 24.08.2026), Kap. 2.1 bis 2.5 und Schaltplan, gelesen 29.12.2026: je Versorgungspin 100 nF
 * (Pins 48 und 49 teilen sich einen), 1 µF an VREG_VIN und VREG_VOUT, 1 kΩ zwischen QSPI_SS und BOOTSEL, 27 Ω in D+ und D−, Quarz ABM8-272-T3 (12 MHz)
 * mit 15 pF je Seite und 1 kΩ in der XOUT-Leitung. RUN und SWD haben beim Reset einen internen Pull-up (Datenblatt Tab. 639, 640).
 */
export const RP2040_BLOCK: CircuitBlock = {
  id: 'rp2040', title: 'RP2040 Grundbeschaltung (Chip auf der Platine)', descr: 'RP2040 im QFN-56 mit 16-MB-Flash, 12-MHz-Quarz, Stützkondensatoren, BOOTSEL- und RESET-Taster, SWD-Stiftleiste und USB direkt am Chip.',
  parts: [
    { key: 'U', symbol: 'MCU_RaspberryPi:RP2040', value: 'RP2040', footprint: 'Package_DFN_QFN:QFN-56-1EP_7x7mm_P0.4mm_EP3.2x3.2mm', lcsc: 'C2040', at: [0, 0], board: [0, 0, 0] },
    { key: 'F', symbol: 'Memory_Flash:W25Q128JVS', value: 'W25Q128JVSIQ', footprint: 'Package_SO:SOIC-8_5.3x5.3mm_P1.27mm', lcsc: 'C97521', at: [-36, -26], board: [-2.6, -11, 270] },
    crystal('12MHz', 'C20625731', [-36, 10], [-2.2, 8.3, 0]),
    n100('C1', [-30, -14], [-5.2, -2.6, 0]), n100('C2', [-34, -14], [-5.2, 1, 0]), n100('C3', [-38, -14], [0.45, 5.2, 90]), n100('C4', [-42, -14], [5.2, 1, 180]), n100('C5', [-46, -14], [5.2, -2.6, 180]),
    n100('C6', [-50, -14], [0.4, -5.2, 270]), n100('C7', [-54, -14], [3.6, -5.2, 270]),
    c4('C8', '1µF', 'C52923', [-30, -4], [2.6, -5.2, 270]), c4('C9', '1µF', 'C52923', [-34, -4], [1.6, -5.2, 270]), n100('C10', [-38, -4], [-0.6, -5.2, 270]), n100('C11', [-42, -4], [1.45, 5.2, 90]),
    n100('C12', [-28, -26], [-7.6, -11, 90]), c8('C13', '10µF/25V', 'C15850', [-46, -4], [-8, -4, 90]),
    c4('C14', '15p', 'C1548', [-44, 14], [-4.95, 8.3, 90]), c4('C15', '15p', 'C1548', [-26, 14], [0.55, 9.3, 270]),
    r4('R1', '1k', 'C11702', [-26, 6], [0.55, 7.25, 270]), r4('R2', '10k', 'C25744', [-46, -30], [-6.6, -7, 0]), r4('R3', '1k', 'C11702', [-46, -22], [-6.6, -8.2, 0]),
    r4('R4', '27', 'C25100', [30, -20], [4.6, -7, 90]), r4('R5', '27', 'C25100', [34, -20], [5.6, -7, 90]), r4('R6', '10k', 'C25744', [-30, 24], [3, 6, 0]),
    button('SW1', 'RESET', [-38, 24], [7, 9, 0]), button('SW2', 'BOOTSEL', [-54, -22], [-11, -8, 90]),
    { key: 'J', symbol: 'Connector_Generic:Conn_01x03', value: 'SWD', footprint: 'Connector_PinHeader_2.54mm:PinHeader_1x03_P2.54mm_Vertical', at: [36, 6], board: [12, 6, 0] }
  ],
  nets: [
    { name: '+3V3', kind: 'power', pins: ['U.IOVDD', 'U.USB_VDD', 'U.ADC_AVDD', 'U.VREG_VIN', 'F.8', 'C1.1', 'C2.1', 'C3.1', 'C4.1', 'C5.1', 'C6.1', 'C7.1', 'C8.1', 'C12.1', 'C13.1', 'R2.1', 'R6.1'], descr: '3,3 V (USB braucht 3,135–3,63 V)' },
    { name: 'GND', kind: 'power', pins: ['U.GND', 'U.TESTEN', 'F.4', 'Y.G', 'C1.2', 'C2.2', 'C3.2', 'C4.2', 'C5.2', 'C6.2', 'C7.2', 'C8.2', 'C9.2', 'C10.2', 'C11.2', 'C12.2', 'C13.2', 'C14.2', 'C15.2', 'SW1.2', 'SW2.2', 'J.2'] },
    { name: 'RP_1V1', kind: 'local', pins: ['U.VREG_VOUT', 'U.DVDD', 'C9.1', 'C10.1', 'C11.1'], descr: 'Kernspannung 1,1 V aus dem Regler im Chip' },
    { name: 'RP_XIN', kind: 'local', pins: ['U.XIN', 'Y.1', 'C14.1'] }, { name: 'RP_XOUT', kind: 'local', pins: ['U.XOUT', 'R1.1'] }, { name: 'RP_XTAL', kind: 'local', pins: ['R1.2', 'Y.3', 'C15.1'] },
    { name: 'QSPI_SS', kind: 'local', pins: ['U.~{QSPI_SS}', 'F.1', 'R2.2', 'R3.1'] }, { name: 'RP_BOOT', kind: 'local', pins: ['R3.2', 'SW2.1'] },
    { name: 'QSPI_SCLK', kind: 'local', pins: ['U.QSPI_SCLK', 'F.6'] }, { name: 'QSPI_SD0', kind: 'local', pins: ['U.QSPI_SD0', 'F.5'] }, { name: 'QSPI_SD1', kind: 'local', pins: ['U.QSPI_SD1', 'F.2'] },
    { name: 'QSPI_SD2', kind: 'local', pins: ['U.QSPI_SD2', 'F.3'] }, { name: 'QSPI_SD3', kind: 'local', pins: ['U.QSPI_SD3', 'F.7'] },
    { name: 'RP_USB_DP', kind: 'local', pins: ['U.USB_DP', 'R4.1'] }, { name: 'RP_USB_DM', kind: 'local', pins: ['U.USB_DM', 'R5.1'] },
    { name: 'USB_DP', kind: 'port', pins: ['R4.2'], descr: 'D+' }, { name: 'USB_DM', kind: 'port', pins: ['R5.2'], descr: 'D−' },
    { name: 'MCU_RST', kind: 'port', pins: ['U.RUN', 'R6.2', 'SW1.1'], descr: 'RUN: Low = Reset' },
    { name: 'SWCLK', kind: 'port', pins: ['U.SWCLK', 'J.1'] }, { name: 'SWDIO', kind: 'port', pins: ['U.SWDIO', 'J.3'] }
  ],
  notes: [
    'Programmieren über USB: BOOTSEL halten, RESET kurz drücken. Der Chip meldet sich als Laufwerk, die UF2-Datei darauf ziehen. SWD-Stiftleiste: 1 SWCLK, 2 GND, 3 SWDIO.',
    'Je 100 nF dicht an die Versorgungspins, je 1 µF dicht an VREG_VIN (Pin 44) und VREG_VOUT (Pin 45).',
    'Flash dicht an die QSPI-Pins, Quarz mit seinen Kondensatoren dicht an XIN und XOUT. Raspberry Pi rät dringend zu genau diesem Quarz.',
    'Die beiden 27-Ω-Widerstände dicht an den Chip. Unter dem Chip Masse mit Durchkontaktierungen im Kühlpad.'
  ]
}

/**
 * ST DS12589 Rev 6 (STM32G431x6/x8/xB) und AN5093 Rev 2, gelesen 29.12.2026. Pins nach Tab. 12, Spalte LQFP48. Je VDD 100 nF und zusammen 10 µF, an VDDA und
 * VREF+ je 1 µF und 100 nF (AN5093, Kap. 7.4); VREF+ darf an VDDA liegen (Kap. 2.1). HSE 4–48 MHz (Tab. 40), kritische Steilheit höchstens 1,5 mA/V:
 * Der Quarz X32258MOB4SI (8 MHz, 12 pF, 180 Ω) braucht rund 0,5 mA/V. NRST 100 nF (Kap. „Reset"). PB8 ist BOOT0: Low = Start aus dem Flash (Tab. 5).
 */
export const STM32G431_BLOCK: CircuitBlock = {
  id: 'stm32g431', title: 'STM32G431CBT6 Grundbeschaltung (3,3 V, 170 MHz)', descr: 'STM32G431CBT6 im LQFP-48 mit Stützkondensatoren, 8-MHz-Quarz, RESET-Taster und SWD-Stiftleiste.',
  parts: [
    { key: 'U', symbol: 'MCU_ST_STM32G4:STM32G431CBTx', value: 'STM32G431CBT6', footprint: 'Package_QFP:LQFP-48_7x7mm_P0.5mm', lcsc: 'C529355', at: [0, 0], board: [0, 0, 0] },
    c6('C1', '100n', 'C14663', [-30, -20], [-3, -6.8, 0]), c6('C2', '100n', 'C14663', [-34, -20], [6.8, -3, 90]), c6('C3', '100n', 'C14663', [-38, -20], [3.3, 6.8, 0]),
    c6('C4', '100n', 'C14663', [-42, -20], [-6.8, -3.6, 90]), c8('C5', '10µF/25V', 'C15850', [-46, -20], [7.2, 3.6, 90]),
    c6('C6', '1µF', 'C15849', [-30, -8], [1, 8.6, 0]), c6('C7', '100n', 'C14663', [-34, -8], [0.3, 6.8, 0]), c6('C11', '1µF', 'C15849', [-38, -8], [-2.6, 8.6, 0]), c6('C12', '100n', 'C14663', [-42, -8], [-2.7, 6.8, 0]),
    crystal('8MHz', 'C2682775', [-34, 6], [-10, -0.6, 90]), c6('C8', '18p', 'C1647', [-42, 10], [-10, -3.6, 0]), c6('C9', '18p', 'C1647', [-28, 10], [-12.6, 1.6, 90]),
    c6('C10', '100n', 'C14663', [-34, 20], [-6.8, 3, 90]), button('SW1', 'RESET', [-42, 20], [-10, 5, 0]), r6('R1', '10k', 'C25804', [30, -10], [0.6, -6.8, 0]),
    { key: 'J', symbol: 'Connector_Generic:Conn_01x05', value: 'SWD', footprint: 'Connector_PinHeader_2.54mm:PinHeader_1x05_P2.54mm_Vertical', at: [36, 6], board: [12, -5, 0] }
  ],
  nets: [
    { name: '+3V3', kind: 'power', pins: ['U.VDD', 'U.VBAT', 'U.VDDA', 'U.VREF+', 'C1.1', 'C2.1', 'C3.1', 'C4.1', 'C5.1', 'C6.1', 'C7.1', 'C11.1', 'C12.1', 'J.1'], descr: '3,3 V' },
    { name: 'GND', kind: 'power', pins: ['U.VSS', 'U.VSSA', 'C1.2', 'C2.2', 'C3.2', 'C4.2', 'C5.2', 'C6.2', 'C7.2', 'C8.2', 'C9.2', 'C10.2', 'C11.2', 'C12.2', 'Y.G', 'SW1.2', 'R1.2', 'J.3'] },
    { name: 'STM_OSC_IN', kind: 'local', pins: ['U.PF0', 'Y.1', 'C8.1'] }, { name: 'STM_OSC_OUT', kind: 'local', pins: ['U.PF1', 'Y.3', 'C9.1'] },
    { name: 'MCU_RST', kind: 'port', pins: ['U.PG10', 'C10.1', 'SW1.1', 'J.5'], descr: 'NRST: Low = Reset' }, { name: 'STM_BOOT0', kind: 'local', pins: ['U.PB8', 'R1.1'] },
    { name: 'SWDIO', kind: 'port', pins: ['U.PA13', 'J.4'] }, { name: 'SWCLK', kind: 'port', pins: ['U.PA14', 'J.2'] }
  ],
  notes: [
    'SWD-Stiftleiste: 1 3,3 V, 2 SWCLK, 3 GND, 4 SWDIO, 5 RESET. Programmiergerät ST-LINK auf 3,3 V; Pin 1 ist nur der Messpunkt für die Zielspannung.',
    'BOOT0 (PB8) liegt über 10 kΩ an Masse: Der Chip startet immer aus dem eigenen Flash.',
    'Je 100 nF dicht an die VDD-Pins, je 1 µF und 100 nF dicht an VDDA und VREF+; Quarz und Lastkondensatoren dicht an die Pins 5 und 6, darunter Masse.'
  ]
}

/**
 * Espressif ESP32-C6-MINI-1 Datenblatt v1.5, gelesen 29.12.2026: Pins nach Tab. 3-1, Startpins nach Tab. 4-1, Quelle mindestens 0,5 A, EN mit 10 kΩ und 1 µF (Kap. 9).
 * Download: GPIO9 Low und GPIO8 High beim Reset, beide über 10 kΩ an 3,3 V.
 */
export const ESP32C6_BLOCK: CircuitBlock = {
  id: 'esp32c6', title: 'ESP32-C6 Grundbeschaltung', descr: 'Modul ESP32-C6-MINI-1 mit Stützkondensatoren, Reset-Glied, Pull-ups an den Startpins, Boot- und Reset-Taster und USB direkt am Modul.',
  parts: [
    { key: 'U', symbol: 'RF_Module:ESP32-C6-MINI-1', value: 'ESP32-C6-MINI-1-N4', footprint: 'RF_Module:ESP32-C6-MINI-1', lcsc: 'C5736265', at: [0, 0], board: [0, 0, 0] },
    c8('C2', '10µF/25V', 'C15850', [-22, 0], [-9.6, -3.6, 90]), c6('C3', '100n', 'C14663', [-26, 0], [-9.4, -0.2, 90]), r6('R1', '10k', 'C25804', [-14, 0], [-9.4, 3.1, 90]), c6('C1', '1µF/50V', 'C15849', [-18, 0], [-9.4, 6.4, 90]),
    r6('R2', '10k', 'C25804', [-30, 0], [5, 8.2, 90]), r6('R3', '10k', 'C25804', [-34, 0], [3, 8.2, 90]),
    button('SW1', 'RESET', [-16, 8], [-14, 4, 90]), button('SW2', 'BOOT', [-26, 8], [9, 9, 0])
  ],
  nets: [
    { name: '+3V3', kind: 'power', pins: ['U.3V3', 'R1.1', 'R2.1', 'R3.1', 'C2.1', 'C3.1'], descr: '3,0–3,6 V, mindestens 0,5 A' },
    { name: 'GND', kind: 'power', pins: ['U.GND', 'C1.2', 'C2.2', 'C3.2', 'SW1.2', 'SW2.2'] },
    { name: 'USB_DP', kind: 'port', pins: ['U.IO13'], descr: 'D+ (IO13)' }, { name: 'USB_DM', kind: 'port', pins: ['U.IO12'], descr: 'D− (IO12)' },
    { name: 'ESP_EN', kind: 'local', pins: ['U.EN', 'R1.2', 'C1.1', 'SW1.1'] }, { name: 'ESP_BOOT', kind: 'local', pins: ['U.IO9', 'R2.2', 'SW2.1'] }, { name: 'ESP_IO8', kind: 'local', pins: ['U.IO8', 'R3.2'] }
  ],
  nc: ['U.NC', 'U.IO4', 'U.IO5', 'U.IO15'],
  notes: [
    'Die Antenne muss über die Platinenkante ragen oder Kupfer auf allen Lagen unter ihr frei bleiben (Sperrfläche laut Datenblatt).',
    'Die Stützkondensatoren dicht an den 3V3-Pin; das Modul zieht beim Senden kurz bis rund 0,4 A, verlangt ist eine Quelle ab 0,5 A.',
    'IO8 und IO9 legen beim Start die Betriebsart fest: beide über 10 kΩ an 3,3 V, IO9 am BOOT-Taster. IO4, IO5 und IO15 sind Startpins für Sonderfälle und bleiben offen.',
    'Programmieren über USB: BOOT halten, RESET kurz drücken. IO12/IO13 sind damit belegt.'
  ]
}
