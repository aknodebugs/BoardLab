// Strommessung am Eingang und Anschluss für ein RFID-Lesemodul.
import type { CircuitBlock } from '../schematic/blocks'

const C6 = 'Capacitor_SMD:C_0603_1608Metric', R6 = 'Resistor_SMD:R_0603_1608Metric'
/** Messwiderstand 10 mΩ, 2 W, 1 %, 2512 (PSA FMF25FPJR010-LH, LCSC C105366, 65338 Stück am 25.12.2026) */
export const SHUNT = { ohm: 0.01, watt: 2 } as const
/** Höchster Dauerstrom durch den Messwiderstand: halbe Nennleistung (1 W) */
export const SENSE_MAX_A = 10
/**
 * Messbausteine nach der Spannung, die beim Stoß an den Messeingängen steht (Absolute Maximum Ratings).
 * INA219: TI SBOS448G (12/2015), gelesen 25.12.2026 – Messeingänge höchstens 26 V, Versorgung 3–5,5 V, ±320 mV; SOT-23-8 nach Tab. „Pin Functions".
 *   INA219AIDCNR, LCSC C87469, 5535 Stück.
 * INA228: TI SLYS021A (05/2022), gelesen 25.12.2026 – Messeingänge höchstens 85 V, Versorgung 2,7–5,5 V, ±163,84 mV; VSSOP-10.
 *   INA228AIDGSR, LCSC C2887910, 786 Stück.
 * Beide: A0 und A1 an Masse = Adresse 0x40.
 */
export const SENSORS = [
  { type: 'INA219', vAbs: 26, lsbA: 0.001, symbol: 'Sensor_Energy:INA219AxDCN', value: 'INA219AIDCN', footprint: 'Package_TO_SOT_SMD:SOT-23-8', lcsc: 'C87469' },
  { type: 'INA228', vAbs: 85, lsbA: 0.0001, symbol: 'Sensor_Energy:INA228', value: 'INA228AIDGS', footprint: 'Package_SO:TSSOP-10_3x3mm_P0.5mm', lcsc: 'C2887910' }
] as const
export const senseFor = (surge: number) => SENSORS.find(s => s.vAbs >= surge)

export function currentSenseBlock(surge: number): CircuitBlock {
  const s = senseFor(surge) ?? SENSORS[1], big = s.type === 'INA228', pin = (n: string) => `U.${n}`
  return {
    id: 'isense', title: `Strommessung (${s.type}, Messwiderstand 10 mΩ)`, descr: 'Misst Strom und Spannung der Versorgung über I²C, bis 10 A.',
    parts: [
      { key: 'R', symbol: 'Device:R', value: '10mΩ/2W', footprint: 'Resistor_SMD:R_2512_6332Metric', lcsc: 'C105366', at: [0, -8], board: [0, 0, 0] },
      { key: 'U', symbol: s.symbol, value: s.value, footprint: s.footprint, lcsc: s.lcsc, at: [0, 6], board: [0, 8, 90] },
      { key: 'C', symbol: 'Device:C', value: '100n', footprint: C6, lcsc: 'C14663', at: [24, 8], board: [4, 8, 90] },
      // Eingangsfilter nach INA219 Kap. 8.4.1, Bild 14: 10 Ω je Leitung. Die Messleitungen sind damit eigene dünne Netze und nicht Teil der Lastbahn
      { key: 'R1', symbol: 'Device:R', value: '10', footprint: R6, lcsc: 'C22859', at: [-18, -2], rot: 90, board: [-1.6, 3.6, 90] },
      { key: 'R2', symbol: 'Device:R', value: '10', footprint: R6, lcsc: 'C22859', at: [18, -2], rot: 90, board: [1.6, 3.6, 90] },
      { key: 'C1', symbol: 'Device:C', value: '100n/50V', footprint: C6, lcsc: 'C14663', at: [-24, 8], board: [-4, 8, 90] }
    ],
    nets: [
      { name: 'VIN_S', kind: 'power', pins: ['R.1', 'R1.1'], descr: 'Seite der Versorgung' },
      { name: 'VIN', kind: 'power', pins: ['R.2', 'R2.1'], descr: 'Seite der Verbraucher' },
      { name: 'SNS_P', kind: 'local', pins: ['R1.2', 'C1.1', pin(big ? 'Vin+' : 'IN+')] },
      { name: 'SNS_N', kind: 'local', pins: ['R2.2', 'C1.2', pin(big ? 'Vin-' : 'IN-'), ...(big ? [pin('Vbus')] : [])] },
      { name: '+3V3', kind: 'power', pins: [pin('VS'), 'C.1'] },
      { name: 'GND', kind: 'power', pins: [pin('GND'), pin('A0'), pin('A1'), 'C.2'] },
      { name: 'SDA', kind: 'port', pins: [pin('SDA')] }, { name: 'SCL', kind: 'port', pins: [pin('SCL')] }
    ],
    ...(big ? { nc: [pin('~{Alert}')] } : {}),
    notes: [
      `Adresse 0x40. 1 A ergibt 10 mV am Messwiderstand; kleinste Stufe der Anzeige rund ${big ? '0,1' : '1'} mA (Richtwert, dazu 1 % Toleranz des Widerstands).`,
      '10 Ω in jeder Messleitung und 100 nF dazwischen halten Störungen fern (Datenblatt, Eingangsfilter).',
      'Die beiden Messleitungen gehören innen an die Pads des Messwiderstands, nicht an die stromführende Bahn (Vierleitermessung).'
    ]
  }
}

/**
 * Stiftleiste für ein Lesemodul mit MFRC522 an SPI. Zwei Stiftfolgen sind im Umlauf (nachgelesen 2026-12-26):
 * - irq5: SDA, SCK, MOSI, MISO, IRQ, GND, RST, 3,3 V – die verbreiteten Module (wiki.kewl.org/interfaces:rc522 und components101.com/wireless/rc522-rfid-module, dort vom anderen Ende gezählt).
 * - irq1: IRQ, NSS, SCK, MOSI, MISO, GND, RST, VCC – Joy-IT SBC-RFID-RC522 (Handbuch 23.04.2024, Bild S. 3).
 * GND, RST und Plus liegen in beiden gleich: Eine Verwechslung zerstört nichts, das Modul antwortet nur nicht. Welche gilt, fragt rfid.belegung; der Aufdruck nennt die Netze.
 */
export function rfidBlock(order: 'irq5' | 'irq1' = 'irq5'): CircuitBlock {
  const [nss, sck, mosi, miso, irq] = order === 'irq5' ? [1, 2, 3, 4, 5] : [2, 3, 4, 5, 1], joy = order === 'irq1'
  return {
    id: 'rfid', title: 'Anschluss für RFID-/NFC-Lesemodul (RC522, SPI)', descr: 'Stiftleiste 8-polig für ein Lesemodul mit MFRC522, 3,3 V, mit Stützkondensator.',
    parts: [
      { key: 'J', symbol: 'Connector_Generic:Conn_01x08', value: 'RFID RC522', footprint: 'Connector_PinHeader_2.54mm:PinHeader_1x08_P2.54mm_Vertical', at: [0, 0], board: [0, 0, 0] },
      { key: 'C', symbol: 'Device:C', value: '10µF/25V', footprint: 'Capacitor_SMD:C_0805_2012Metric', lcsc: 'C15850', at: [12, 8], board: [3.4, 16.5, 90] }
    ],
    nets: [
      { name: '+3V3', kind: 'power', pins: ['J.8', 'C.1'] }, { name: 'GND', kind: 'power', pins: ['J.6', 'C.2'] },
      { name: 'RFID_NSS', kind: 'port', pins: [`J.${nss}`] }, { name: 'RFID_SCK', kind: 'port', pins: [`J.${sck}`] }, { name: 'RFID_MOSI', kind: 'port', pins: [`J.${mosi}`] },
      { name: 'RFID_MISO', kind: 'port', pins: [`J.${miso}`] }, { name: 'RFID_RST', kind: 'port', pins: ['J.7'] }
    ],
    nc: [`J.${irq}`],
    notes: [
      `Belegung ${joy ? '1 IRQ (frei), 2 NSS/SDA, 3 SCK, 4 MOSI, 5 MISO, 6 GND, 7 RST, 8 3,3 V (Joy-IT)' : '1 SDA/NSS, 2 SCK, 3 MOSI, 4 MISO, 5 IRQ (frei), 6 GND, 7 RST, 8 3,3 V (verbreitete Module)'}. Es gibt RC522-Module mit anderer Reihenfolge (${joy ? 'IRQ an Stift 5' : 'Joy-IT: IRQ an Stift 1'}): Aufdruck von Modul und Platine vergleichen, bevor es gesteckt wird.`,
      'Leseantenne mindestens 2 cm von Metall, Akku und Masseflächen entfernt (Richtwert); Kabel unter 20 cm (Richtwert).'
    ]
  }
}
