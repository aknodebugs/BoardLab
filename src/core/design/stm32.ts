// STM32F103C8T6: Grundbeschaltung für den Baukasten. Programmiert wird über SWD; USB im Chip ist hier nicht beschaltet.
import type { BlockPart, CircuitBlock } from '../schematic/blocks'

const R = 'Resistor_SMD:R_0603_1608Metric', C6 = 'Capacitor_SMD:C_0603_1608Metric', C8 = 'Capacitor_SMD:C_0805_2012Metric'
const res = (key: string, value: string, lcsc: string, at: [number, number], board: [number, number, number]): BlockPart => ({ key, symbol: 'Device:R', value, footprint: R, lcsc, at, board })
const cap = (key: string, value: string, lcsc: string, at: [number, number], board: [number, number, number], footprint = C6): BlockPart => ({ key, symbol: 'Device:C', value, footprint, lcsc, at, board })

/**
 * ST DS5319 Rev 20 (STM32F103x8/xB), gelesen 25.12.2026. Pins nach Tab. 5, Spalte LQFP48, gleich im Symbol der Bibliothek. Versorgung nach Bild 14:
 * je VDD-Pin 100 nF, dazu 4,7 µF an VDD (hier 10 µF), an VDDA 1 µF und 10 nF. HSE 4–16 MHz (Tab. 22), Startsteilheit mindestens 25 mA/V: Der
 * Quarz X32258MOB4SI (8 MHz, 12 pF, 180 Ω) braucht rund 0,4 mA/V. NRST hat 30–50 kΩ innen, 100 nF nach Masse (Bild 31).
 * LCSC C8734, 115 699 Stück im Sortiment von JLCPCB am 25.12.2026. Stiftleiste in der Reihenfolge der SWD-Leiste der ST-Nucleo-Platinen (UM1724).
 */
export const STM32_BLOCK: CircuitBlock = {
  id: 'stm32f103', title: 'STM32F103C8T6 Grundbeschaltung (3,3 V, 8 MHz)', descr: 'STM32F103C8T6 im LQFP-48 mit Stützkondensatoren, 8-MHz-Quarz, RESET-Taster und SWD-Stiftleiste.',
  parts: [
    { key: 'U', symbol: 'MCU_ST_STM32F1:STM32F103C8Tx', value: 'STM32F103C8T6', footprint: 'Package_QFP:LQFP-48_7x7mm_P0.5mm', lcsc: 'C8734', at: [0, 0], board: [0, 0, 0] },
    cap('C1', '100n', 'C14663', [-30, -20], [-3, -6.8, 0]), cap('C2', '100n', 'C14663', [-34, -20], [6.8, -3, 90]), cap('C3', '100n', 'C14663', [-38, -20], [3, 6.8, 0]),
    cap('C4', '100n', 'C14663', [-42, -20], [-6.8, -3.6, 90]), cap('C5', '10µF/25V', 'C15850', [-46, -20], [7.2, 3.6, 90], C8),
    cap('C6', '1µF', 'C15849', [-30, -8], [-8.4, 3.4, 90]), cap('C7', '10n', 'C57112', [-34, -8], [-6.6, 3.4, 90]),
    { key: 'Y', symbol: 'Device:Crystal_GND24', value: '8MHz', footprint: 'Crystal:Crystal_SMD_3225-4Pin_3.2x2.5mm', lcsc: 'C2682775', at: [-34, 6], board: [-10, -0.6, 90] },
    cap('C8', '18p', 'C1647', [-42, 10], [-10, -3.6, 0]), cap('C9', '18p', 'C1647', [-28, 10], [-12.6, 1.6, 90]),
    cap('C10', '100n', 'C14663', [-34, 20], [-3, 7, 0]),
    { key: 'SW1', symbol: 'Switch:SW_Push', value: 'RESET', footprint: 'Button_Switch_SMD:SW_SPST_B3U-1000P', lcsc: 'C231329', at: [-42, 20], board: [-3, 10, 0] },
    res('R1', '10k', 'C25804', [30, -10], [0.6, -6.8, 0]), res('R2', '10k', 'C25804', [34, -10], [0, 6.8, 0]),
    { key: 'J', symbol: 'Connector_Generic:Conn_01x05', value: 'SWD', footprint: 'Connector_PinHeader_2.54mm:PinHeader_1x05_P2.54mm_Vertical', at: [36, 6], board: [12, -5, 0] }
  ],
  nets: [
    { name: '+3V3', kind: 'power', pins: ['U.VDD', 'U.VBAT', 'U.VDDA', 'C1.1', 'C2.1', 'C3.1', 'C4.1', 'C5.1', 'C6.1', 'C7.1', 'J.1'], descr: '3,3 V (2,0–3,6 V)' },
    { name: 'GND', kind: 'power', pins: ['U.VSS', 'U.VSSA', 'C1.2', 'C2.2', 'C3.2', 'C4.2', 'C5.2', 'C6.2', 'C7.2', 'C8.2', 'C9.2', 'C10.2', 'Y.G', 'SW1.2', 'R1.2', 'R2.2', 'J.3'] },
    { name: 'STM_OSC_IN', kind: 'local', pins: ['U.PD0', 'Y.1', 'C8.1'] }, { name: 'STM_OSC_OUT', kind: 'local', pins: ['U.PD1', 'Y.3', 'C9.1'] },
    { name: 'MCU_RST', kind: 'port', pins: ['U.NRST', 'C10.1', 'SW1.1', 'J.5'] },
    { name: 'STM_BOOT0', kind: 'local', pins: ['U.BOOT0', 'R1.1'] }, { name: 'STM_BOOT1', kind: 'local', pins: ['U.PB2', 'R2.1'] },
    { name: 'SWDIO', kind: 'port', pins: ['U.PA13', 'J.4'] }, { name: 'SWCLK', kind: 'port', pins: ['U.PA14', 'J.2'] }
  ],
  notes: [
    'SWD-Stiftleiste: 1 3,3 V, 2 SWCLK, 3 GND, 4 SWDIO, 5 RESET. Programmiergerät ST-LINK auf 3,3 V; Pin 1 ist nur der Messpunkt für die Zielspannung.',
    'BOOT0 und BOOT1 liegen über 10 kΩ an Masse: Der Chip startet immer aus dem eigenen Flash.',
    'Je 100 nF dicht an die VDD-Pins, 1 µF und 10 nF dicht an VDDA; Quarz und Lastkondensatoren dicht an die Pins 5 und 6, darunter Masse.',
    'Es sind Nachbauten im Umlauf – beim Kauf auf den Händler achten.'
  ]
}
