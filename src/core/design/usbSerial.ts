// USB-Seriell-Wandler für Controller ohne USB (ESP32-WROOM, ESP8266, ATmega): CH340C an 3,3 V, damit die Pegel zum Controller passen.
// Transistoren MMBT3904: JSCJ Rev. 2.1, gelesen 25.12.2026 – 1 Basis, 2 Emitter, 3 Kollektor, 40 V, 200 mA. CH340C: Pintabelle SOP16 in CH340DS1 V3C, Pin 1 GND … 16 VCC wie im Symbol.
// V3 liegt bei 3,3 V Versorgung an VCC (WCH CH340, Datenblatt 1, Pin V3). Reset und Startart schalten zwei Transistoren aus DTR und RTS:
// Geprüft am 25.12.2026: gleiche Schaltung und gleiche Wahrheitstabelle wie im Schaltplan ESP32_DevKitc_V4 von Espressif (06.12.2017, „Auto program“:
// Q1 Basis über 10 kΩ an DTR, Emitter an RTS, Kollektor an EN; Q2 spiegelbildlich an IO0). DTR# und RTS# sind am CH340C wie dort am CP2102N aktiv Low
// (WCH CH340DS1, Pintabelle und Kap. 5.2); die 10 kΩ und der Emitter ziehen DTR# beim Anmelden am USB nicht nach Masse, der 4,7-kΩ-Modus bleibt aus.
//   DTR aktiv, RTS nicht → BOOT Low; RTS aktiv, DTR nicht → Reset Low; beide gleich → beide frei (so erwartet es das Flash-Programm esptool).
// Der CH340C führt DTR und RTS invertiert heraus (aktiv = Low): Der Transistor, dessen Emitter am aktiven Ausgang liegt, zieht nach Masse.
import type { CircuitBlock } from '../schematic/blocks'

const R = 'Resistor_SMD:R_0603_1608Metric', C6 = 'Capacitor_SMD:C_0603_1608Metric', SOT = 'Package_TO_SOT_SMD:SOT-23'

/** auto: Reset und BOOT über DTR/RTS schalten (ESP-Module mit MCU_RST und MCU_BOOT) */
export function usbSerial33(auto: boolean): CircuitBlock {
  const npn = (key: string, x: number, y: number) => ({ key, symbol: 'Transistor_BJT:MMBT3904', value: 'MMBT3904', footprint: SOT, lcsc: 'C20526', at: [x, y] as [number, number], board: [x / 2, y / 2, 0] as [number, number, number] })
  const r10 = (key: string, x: number, y: number) => ({ key, symbol: 'Device:R', value: '10k', footprint: R, lcsc: 'C25804', at: [x, y] as [number, number], board: [x / 2 - 1, y / 2, 90] as [number, number, number] })
  return {
    id: 'usbuart', title: `USB-Seriell-Wandler (CH340C an 3,3 V${auto ? ', mit automatischem Reset' : ''})`, descr: 'USB auf UART mit 3,3-V-Pegeln, eingebauter Takt.',
    parts: [
      { key: 'U', symbol: 'Interface_USB:CH340C', value: 'CH340C', footprint: 'Package_SO:SOIC-16_3.9x9.9mm_P1.27mm', lcsc: 'C84681', at: [0, 0], board: [0, 0, 0] },
      { key: 'C1', symbol: 'Device:C', value: '100n', footprint: C6, lcsc: 'C14663', at: [-12, 0], board: [-4.8, 0, 90] },
      ...(auto ? [npn('Q1', 24, -6), npn('Q2', 24, 6), r10('R1', 16, -6), r10('R2', 16, 6)] : [])
    ],
    nets: [
      { name: '+3V3', kind: 'power', pins: ['U.VCC', 'U.V3', 'C1.1'], descr: '3,3 V; V3 liegt dann an VCC' },
      { name: 'GND', kind: 'power', pins: ['U.GND', 'C1.2'] },
      { name: 'USB_DP', kind: 'port', pins: ['U.UD+'] },
      { name: 'USB_DM', kind: 'port', pins: ['U.UD-'] },
      { name: 'MCU_RX', kind: 'port', pins: ['U.TXD'], descr: 'an RX des Mikrocontrollers' },
      { name: 'MCU_TX', kind: 'port', pins: ['U.RXD'], descr: 'an TX des Mikrocontrollers' },
      ...(auto ? [
        { name: 'UART_DTR', kind: 'local' as const, pins: ['U.~{DTR}', 'R1.1', 'Q2.E'] },
        { name: 'UART_RTS', kind: 'local' as const, pins: ['U.~{RTS}', 'R2.1', 'Q1.E'] },
        { name: 'Q_RST_B', kind: 'local' as const, pins: ['R1.2', 'Q1.B'] },
        { name: 'Q_BOOT_B', kind: 'local' as const, pins: ['R2.2', 'Q2.B'] },
        { name: 'MCU_RST', kind: 'port' as const, pins: ['Q1.C'] },
        { name: 'MCU_BOOT', kind: 'port' as const, pins: ['Q2.C'] }
      ] : [])
    ],
    nc: ['U.NC', 'U.~{CTS}', 'U.~{DSR}', 'U.~{RI}', 'U.~{DCD}', 'U.R232', ...(auto ? [] : ['U.~{DTR}', 'U.~{RTS}'])],
    notes: [
      'V3 liegt an VCC, weil der Baustein mit 3,3 V läuft; TXD und RXD haben damit 3,3-V-Pegel.',
      'D+ und D− als Paar kurz und gleich lang zur Buchse führen.',
      ...(auto ? ['Das Flash-Programm schaltet Reset und BOOT über DTR und RTS selbst; die Taster bleiben als Reserve.'] : ['Kein automatischer Reset: Nach dem Start des Ladevorgangs RESET drücken.'])
    ]
  }
}
