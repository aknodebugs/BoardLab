// Schaltungsbausteine: fertige Teilschaltungen (Bauteile, Werte, Footprints, Verbindungen und eine Anordnung für die
// Platine), die als Ganzes in den Schaltplan gesetzt werden. Die Pins sind über ihre Namen aus der KiCad-Bibliothek
// angesprochen – stimmt ein Name nicht, schlägt das Einsetzen fehl, statt falsch zu verbinden.
// Die Werte folgen den Datenblatt-Grundschaltungen; vor der Fertigung gehören sie trotzdem gegen das Datenblatt geprüft.
import type { Vec2 } from '../model'
import { STM32_BLOCK } from '../design/stm32'
import { ESP32C6_BLOCK, RP2040_BLOCK, STM32G431_BLOCK } from '../design/mcuChips'
import type { LibSymbol } from '../library/kicadLib'
import { addLabel, addPower, addSymbol, addWires, buildNetlist, pinEnd, powerKey, snapGrid, symbolBox, symbolPins, toggleNc, toSheet, type Schematic } from './schematic'
import { PART_META } from '../design/partMeta.gen'

export interface BlockPart {
  key: string
  symbol: string; value: string; footprint: string
  lcsc?: string
  /** Herstellernummer und Hersteller, wenn es keine LCSC-Nummer gibt (Klemmen) */
  mpn?: [string, string]
  /** Lage im Schaltplan relativ zum Baustein, in Rasterschritten von 2,54 mm */
  at: [number, number]; rot?: number
  /** Lage auf der Platine relativ zum Baustein: x, y in mm, Drehung in Grad */
  board: [number, number, number]
}
export interface BlockNet {
  name: string
  /** power = Versorgungssymbol, port = Anschluss nach außen (Netzname), local = nur im Baustein (wird bei Bedarf eindeutig gemacht) */
  kind: 'power' | 'port' | 'local'
  /** „Schlüssel.Pin" – Pin als Name (alle Pins dieses Namens) oder Nummer */
  pins: string[]
  descr?: string
}
export interface CircuitBlock {
  id: string; title: string; descr: string
  parts: BlockPart[]; nets: BlockNet[]
  /** Pins, die bewusst offen bleiben */
  nc?: string[]
  /** Hinweise für Layout und Auslegung */
  notes: string[]
}

const R = 'Resistor_SMD:R_0603_1608Metric', C6 = 'Capacitor_SMD:C_0603_1608Metric', C8 = 'Capacitor_SMD:C_0805_2012Metric', C12 = 'Capacitor_SMD:C_1210_3225Metric'

export const BLOCKS: CircuitBlock[] = [
  {
    id: 'usbc', title: 'USB-C-Eingang (USB 2.0)', descr: 'Buchse mit 5,1-kΩ-Widerständen an CC1/CC2 (Gerät, bis 3 A vom Netzteil) und ESD-Schutz auf den Datenleitungen.',
    parts: [
      { key: 'J', symbol: 'Connector:USB_C_Receptacle_USB2.0_16P', value: 'USB-C', footprint: 'Connector_USB:USB_C_Receptacle_HRO_TYPE-C-31-M-12', lcsc: 'C165948', at: [0, 0], board: [0, 0, 0] },
      { key: 'R1', symbol: 'Device:R', value: '5k1', footprint: R, lcsc: 'C23186', at: [13, 0], board: [-3, -9, 90] },
      { key: 'R2', symbol: 'Device:R', value: '5k1', footprint: R, lcsc: 'C23186', at: [17, 0], board: [3, -9, 90] },
      { key: 'U', symbol: 'Power_Protection:USBLC6-2SC6', value: 'USBLC6-2SC6', footprint: 'Package_TO_SOT_SMD:SOT-23-6', lcsc: 'C7519', at: [25, 0], board: [0, -13.5, 0] }
    ],
    nets: [
      { name: 'VBUS', kind: 'power', pins: ['J.VBUS', 'U.VBUS'], descr: '5 V vom Netzteil' },
      { name: 'GND', kind: 'power', pins: ['J.GND', 'J.SHIELD', 'R1.2', 'R2.2', 'U.GND'] },
      { name: 'USB_DP', kind: 'port', pins: ['J.D+', 'U.I/O1'], descr: 'D+' },
      { name: 'USB_DM', kind: 'port', pins: ['J.D-', 'U.I/O2'], descr: 'D−' },
      { name: 'CC1', kind: 'local', pins: ['J.CC1', 'R1.1'] },
      { name: 'CC2', kind: 'local', pins: ['J.CC2', 'R2.1'] }
    ],
    nc: ['J.SBU1', 'J.SBU2'],
    notes: [
      'Buchse an die Platinenkante setzen; D+ und D− als Paar gleich lang und über durchgehender Massefläche führen.',
      'Ohne die beiden 5,1-kΩ-Widerstände liefert ein USB-C-Netzteil keine Spannung.',
      'Die Abschirmung liegt direkt an Masse. VBUS führt bis 3 A – Leiterbahn entsprechend breit (siehe „Strom je Leiterbahn").'
    ]
  },
  {
    id: 'ldo3v3', title: '3,3 V Längsregler (AMS1117, 1 A)', descr: 'Einfacher Regler von 5 V auf 3,3 V mit Ein- und Ausgangskondensator.',
    parts: [
      { key: 'U', symbol: 'Regulator_Linear:AMS1117-3.3', value: 'AMS1117-3.3', footprint: 'Package_TO_SOT_SMD:SOT-223-3_TabPin2', lcsc: 'C6186', at: [0, 0], board: [0, 0, 0] },
      { key: 'C1', symbol: 'Device:C', value: '10µF/25V', footprint: C8, lcsc: 'C15850', at: [-8, 2], board: [-6, 0, 90] },
      { key: 'C2', symbol: 'Device:C_Polarized', value: '22µF/16V', footprint: 'Capacitor_Tantalum_SMD:CP_EIA-3528-21_Kemet-B', lcsc: 'C8020', at: [8, 2], board: [6.6, 0, 90] }
    ],
    nets: [
      { name: '+5V', kind: 'power', pins: ['U.VI', 'C1.1'], descr: 'Eingang 4,75–12 V' },
      { name: '+3V3', kind: 'power', pins: ['U.VO', 'C2.1'], descr: 'Ausgang 3,3 V' },
      { name: 'GND', kind: 'power', pins: ['U.GND', 'C1.2', 'C2.2'] }
    ],
    notes: [
      'Verlustleistung = (Eingang − 3,3 V) × Strom: bei 5 V und 0,5 A rund 0,85 W – die Kühlfahne (Pin 2, Ausgang) braucht Kupferfläche.',
      'Ausgang: 22 µF Tantal, wie im Datenblatt verlangt (der Regler braucht den Serienwiderstand des Kondensators; allein mit Keramik kann er schwingen). Dicht an Pin 2, Polung beachten.',
      'Für Batteriebetrieb ungeeignet (Ruhestrom etwa 5 mA, 1,1 V Mindestabfall).'
    ]
  },
  {
    id: 'buck3v3', title: '3,3 V Abwärtsregler (AP63200, 2 A)', descr: 'Schaltregler von 3,8–32 V auf 3,3 V mit Spule, Rückführteiler, Bootstrap- und Stützkondensatoren.',
    // Diodes DS41326 Rev. 3-2 (11/2024), gelesen 26.12.2026: 3,8–32 V, Einschaltschwelle 3,3–3,7 V, 440 mV Hysterese, 500 kHz, 22 µA; 125 + 68 mΩ, 89 K/W. Sinkt der Eingang
    // fast auf 3,3 V, bleibt der obere Schalter an (Tastgrad rund 100 %, S. 14). Tabelle 1: 196 k/62 k, 100 pF, 6,8 µH, 10 µF, 2 × 22 µF, 100 nF.
    // Der Teiler ist auf ein Viertel verkleinert (47 k/15 k, 470 pF statt 418 pF), damit er aus Teilen ohne Rüstgebühr besteht: Verhältnis 3,13 statt 3,16, Vorhalt bei 7 statt 8 kHz. Der feste Typ AP63203
    // (C780769) ist seit Dezember 2026 bei LCSC und JLCPCB ohne Bestand; der AP63200 hat dieselben Anschlüsse, 8242 Stück am 26.12.2026.
    parts: [
      { key: 'U', symbol: 'Regulator_Switching:AP63200WU', value: 'AP63200WU', footprint: 'Package_TO_SOT_SMD:TSOT-23-6', lcsc: 'C2071868', at: [0, 0], board: [0, 0, 0] },
      { key: 'C1', symbol: 'Device:C', value: '10µF/50V', footprint: C12, lcsc: 'C138687', at: [-10, 0], board: [-4.7, 0, 90] },
      { key: 'C2', symbol: 'Device:C', value: '100n', footprint: C6, lcsc: 'C14663', at: [10, 0], board: [0.5, -3, 0] },
      { key: 'L', symbol: 'Device:L', value: '6,8µH', footprint: 'Inductor_SMD:L_Cenker_CKCS5040', lcsc: 'C354608', at: [14, 0], board: [6, -1, 0] },
      { key: 'C3', symbol: 'Device:C', value: '22µF/25V', footprint: C8, lcsc: 'C45783', at: [18, 0], board: [11.5, -2, 90] },
      { key: 'C4', symbol: 'Device:C', value: '22µF/25V', footprint: C8, lcsc: 'C45783', at: [22, 0], board: [11.5, 1.5, 90] },
      { key: 'R1', symbol: 'Device:R', value: '47k', footprint: R, lcsc: 'C25819', at: [10, 8], board: [1.6, 2.7, 180] },
      { key: 'R2', symbol: 'Device:R', value: '15k', footprint: R, lcsc: 'C22809', at: [4, 8], board: [-1.5, 2.7, 0] },
      { key: 'C5', symbol: 'Device:C', value: '470p', footprint: C6, lcsc: 'C1620', at: [16, 8], board: [4.7, 2.7, 180] }
    ],
    nets: [
      { name: 'VIN', kind: 'power', pins: ['U.IN', 'U.EN', 'C1.1'], descr: 'Eingang 3,8–32 V' },
      { name: '+3V3', kind: 'power', pins: ['L.2', 'C3.1', 'C4.1', 'R1.1', 'C5.1'], descr: 'Ausgang 3,3 V' },
      { name: 'FB', kind: 'local', pins: ['U.FB', 'R1.2', 'R2.1', 'C5.2'] },
      { name: 'GND', kind: 'power', pins: ['U.GND', 'C1.2', 'C3.2', 'C4.2', 'R2.2'] },
      { name: 'SW', kind: 'local', pins: ['U.SW', 'L.1', 'C2.2'] },
      { name: 'BST', kind: 'local', pins: ['U.BST', 'C2.1'] }
    ],
    notes: [
      'Der Eingangskondensator gehört unmittelbar an IN und GND des Reglers – die Schleife IN → Regler → GND so klein wie möglich.',
      'Das Netz SW schaltet hart: kurz und kompakt halten, nichts Empfindliches darunter oder daneben führen.',
      'Der Teiler 47 k/15 k stellt 0,8 V · (1 + 47/15) = 3,31 V ein. Er sitzt dicht an FB und greift am Ausgangskondensator ab, nicht an der Spule.',
      'Spule: 6,8 µH nach Datenblatt, 2,5 A Dauer- und 2,9 A Sättigungsstrom (Strombegrenzung des Reglers typisch 2,8 A); bei leerem Lager passt auf dieselben Pads APV APSWPA5040S6R8MTF (LCSC C5363749, 2,5 A/2,9 A, 56 mΩ). Eingangskondensator mit Spannungsreserve wählen (50 V bei 24 V Eingang).'
    ]
  },
  {
    id: 'esp32s3', title: 'ESP32-S3 Grundbeschaltung', descr: 'Modul ESP32-S3-WROOM-1 mit Stützkondensatoren, Reset-Glied, Boot- und Reset-Taster und USB direkt am Modul.',
    parts: [
      { key: 'U', symbol: 'RF_Module:ESP32-S3-WROOM-1', value: 'ESP32-S3-WROOM-1-N8', footprint: 'RF_Module:ESP32-S3-WROOM-1', lcsc: 'C2913198', at: [0, 0], board: [0, 0, 0] },
      { key: 'R1', symbol: 'Device:R', value: '10k', footprint: R, lcsc: 'C25804', at: [-12, 0], board: [-12, 2, 90] },
      { key: 'C1', symbol: 'Device:C', value: '1µF/50V', footprint: C6, lcsc: 'C15849', at: [-16, 0], board: [-12, 5.5, 90] },
      { key: 'C2', symbol: 'Device:C', value: '10µF/25V', footprint: C8, lcsc: 'C15850', at: [-20, 0], board: [-12, -5, 90] },
      { key: 'C3', symbol: 'Device:C', value: '100n', footprint: C6, lcsc: 'C14663', at: [-24, 0], board: [-12, -1.7, 90] },
      { key: 'R2', symbol: 'Device:R', value: '10k', footprint: R, lcsc: 'C25804', at: [-28, 0], board: [-12, 9, 90] },
      { key: 'SW1', symbol: 'Switch:SW_Push', value: 'RESET', footprint: 'Button_Switch_SMD:SW_SPST_B3U-1000P', lcsc: 'C231329', at: [-14, 8], board: [-17, 3, 90] },
      { key: 'SW2', symbol: 'Switch:SW_Push', value: 'BOOT', footprint: 'Button_Switch_SMD:SW_SPST_B3U-1000P', lcsc: 'C231329', at: [-24, 8], board: [-17, 9, 90] }
    ],
    nets: [
      { name: '+3V3', kind: 'power', pins: ['U.3V3', 'R1.1', 'R2.1', 'C2.1', 'C3.1'], descr: '3,0–3,6 V, mindestens 0,5 A' },
      { name: 'GND', kind: 'power', pins: ['U.GND', 'C1.2', 'C2.2', 'C3.2', 'SW1.2', 'SW2.2'] },
      { name: 'USB_DP', kind: 'port', pins: ['U.USB_D+'], descr: 'D+ (IO20)' },
      { name: 'USB_DM', kind: 'port', pins: ['U.USB_D-'], descr: 'D− (IO19)' },
      { name: 'ESP_EN', kind: 'local', pins: ['U.EN', 'R1.2', 'C1.1', 'SW1.1'] },
      { name: 'ESP_BOOT', kind: 'local', pins: ['U.IO0', 'R2.2', 'SW2.1'] }
    ],
    notes: [
      'Die Antenne muss über die Platinenkante ragen oder Kupfer auf allen Lagen unter ihr frei bleiben (Sperrfläche laut Datenblatt).',
      'Die Stützkondensatoren dicht an den 3V3-Pin; das Modul zieht beim Senden kurz bis 0,5 A.',
      'IO0, IO3, IO45 und IO46 legen beim Start die Betriebsart fest – dort keine Lasten anschließen, die den Pegel ziehen.',
      'Programmieren über USB: BOOT halten, RESET kurz drücken. IO19/IO20 sind damit belegt.'
    ]
  },
  {
    id: 'esp32wroom32', title: 'ESP32-WROOM-32E Grundbeschaltung', descr: 'Modul ESP32-WROOM-32E mit Stützkondensatoren, Reset-Glied, Boot- und Reset-Taster; programmiert wird über UART0.',
    parts: [
      // ohne LCSC-Nummer: Die Bestellnummer hängt an der Flash-Größe (N4/N8/N16) und ist nicht gegen das Sortiment geprüft
      { key: 'U', symbol: 'RF_Module:ESP32-WROOM-32E', value: 'ESP32-WROOM-32E-N4', footprint: 'RF_Module:ESP32-WROOM-32E', lcsc: 'C701341', at: [0, 0], board: [0, 0, 0] },
      { key: 'R1', symbol: 'Device:R', value: '10k', footprint: R, lcsc: 'C25804', at: [-14, 0], board: [-12, 2.2, 90] },
      { key: 'C1', symbol: 'Device:C', value: '1µF/50V', footprint: C6, lcsc: 'C15849', at: [-18, 0], board: [-12, 5.5, 90] },
      { key: 'C2', symbol: 'Device:C', value: '10µF/25V', footprint: C8, lcsc: 'C15850', at: [-22, 0], board: [-12, -4.4, 90] },
      { key: 'C3', symbol: 'Device:C', value: '100n', footprint: C6, lcsc: 'C14663', at: [-26, 0], board: [-12, -1.1, 90] },
      { key: 'R2', symbol: 'Device:R', value: '10k', footprint: R, lcsc: 'C25804', at: [-30, 0], board: [-12, 8.8, 90] },
      { key: 'SW1', symbol: 'Switch:SW_Push', value: 'RESET', footprint: 'Button_Switch_SMD:SW_SPST_B3U-1000P', lcsc: 'C231329', at: [-16, 8], board: [-17, 3, 90] },
      { key: 'SW2', symbol: 'Switch:SW_Push', value: 'BOOT', footprint: 'Button_Switch_SMD:SW_SPST_B3U-1000P', lcsc: 'C231329', at: [-26, 8], board: [-17, 9, 90] }
    ],
    nets: [
      { name: '+3V3', kind: 'power', pins: ['U.VDD', 'R1.1', 'R2.1', 'C2.1', 'C3.1'], descr: '3,0–3,6 V, mindestens 0,5 A' },
      { name: 'GND', kind: 'power', pins: ['U.GND', 'C1.2', 'C2.2', 'C3.2', 'SW1.2', 'SW2.2'] },
      { name: 'MCU_TX', kind: 'port', pins: ['U.TXD0/IO1'], descr: 'UART0 TX des Moduls → RX des Programmieradapters' },
      { name: 'MCU_RX', kind: 'port', pins: ['U.RXD0/IO3'], descr: 'UART0 RX des Moduls ← TX des Programmieradapters' },
      { name: 'MCU_RST', kind: 'port', pins: ['U.EN', 'R1.2', 'C1.1', 'SW1.1'], descr: 'EN: Low = Reset' },
      { name: 'MCU_BOOT', kind: 'port', pins: ['U.IO0', 'R2.2', 'SW2.1'], descr: 'IO0: Low beim Reset = Download' }
    ],
    notes: [
      'Die Antenne muss über die Platinenkante ragen oder Kupfer auf allen Lagen unter ihr frei bleiben (Sperrfläche laut Datenblatt).',
      'Die Stützkondensatoren dicht an den VDD-Pin; das Modul zieht beim Senden kurz bis 0,5 A.',
      'IO0, IO2, IO5, IO12 und IO15 legen beim Start die Betriebsart fest – IO12 darf beim Start nicht High sein (Flash-Spannung).',
      'Programmieren über UART0 (3,3-V-Pegel): BOOT halten, RESET kurz drücken. IO34, IO35, SENSOR_VP und SENSOR_VN sind reine Eingänge.'
    ]
  },
  {
    id: 'esp32c3', title: 'ESP32-C3 Grundbeschaltung', descr: 'Modul ESP32-C3-WROOM-02 mit Stützkondensatoren, Reset-Glied, Pull-ups an den Strapping-Pins, Boot- und Reset-Taster und USB direkt am Modul.',
    parts: [
      // ohne LCSC-Nummer: hängt an der Flash-Größe (N4/H4) und ist nicht gegen das Sortiment geprüft
      { key: 'U', symbol: 'RF_Module:ESP32-C3-WROOM-02', value: 'ESP32-C3-WROOM-02-N4', footprint: 'RF_Module:ESP32-C3-WROOM-02', lcsc: 'C2934560', at: [0, 0], board: [0, 0, 0] },
      { key: 'R1', symbol: 'Device:R', value: '10k', footprint: R, lcsc: 'C25804', at: [-14, 0], board: [-12, 1.9, 90] },
      { key: 'C1', symbol: 'Device:C', value: '1µF/50V', footprint: C6, lcsc: 'C15849', at: [-18, 0], board: [-12, 5.2, 90] },
      { key: 'C2', symbol: 'Device:C', value: '10µF/25V', footprint: C8, lcsc: 'C15850', at: [-22, 0], board: [-12, -4.8, 90] },
      { key: 'C3', symbol: 'Device:C', value: '100n', footprint: C6, lcsc: 'C14663', at: [-26, 0], board: [-12, -1.4, 90] },
      { key: 'R2', symbol: 'Device:R', value: '10k', footprint: R, lcsc: 'C25804', at: [-30, 0], board: [12, 3.6, 90] },
      { key: 'R3', symbol: 'Device:R', value: '10k', footprint: R, lcsc: 'C25804', at: [-34, 0], board: [12, -3.3, 90] },
      { key: 'R4', symbol: 'Device:R', value: '10k', footprint: R, lcsc: 'C25804', at: [-38, 0], board: [12, 0.2, 90] },
      { key: 'SW1', symbol: 'Switch:SW_Push', value: 'RESET', footprint: 'Button_Switch_SMD:SW_SPST_B3U-1000P', lcsc: 'C231329', at: [-16, 8], board: [-17, 2.5, 90] },
      { key: 'SW2', symbol: 'Switch:SW_Push', value: 'BOOT', footprint: 'Button_Switch_SMD:SW_SPST_B3U-1000P', lcsc: 'C231329', at: [-26, 8], board: [17, 2, 90] }
    ],
    nets: [
      { name: '+3V3', kind: 'power', pins: ['U.3V3', 'R1.1', 'R2.1', 'R3.1', 'R4.1', 'C2.1', 'C3.1'], descr: '3,0–3,6 V, mindestens 0,5 A' },
      { name: 'GND', kind: 'power', pins: ['U.GND', 'C1.2', 'C2.2', 'C3.2', 'SW1.2', 'SW2.2'] },
      { name: 'USB_DP', kind: 'port', pins: ['U.IO19'], descr: 'D+ (IO19)' },
      { name: 'USB_DM', kind: 'port', pins: ['U.IO18'], descr: 'D− (IO18)' },
      { name: 'ESP_EN', kind: 'local', pins: ['U.EN', 'R1.2', 'C1.1', 'SW1.1'] },
      { name: 'ESP_BOOT', kind: 'local', pins: ['U.IO9', 'R2.2', 'SW2.1'] },
      { name: 'ESP_IO2', kind: 'local', pins: ['U.IO2', 'R3.2'] },
      { name: 'ESP_IO8', kind: 'local', pins: ['U.IO8', 'R4.2'] }
    ],
    notes: [
      'Die Antenne muss über die Platinenkante ragen oder Kupfer auf allen Lagen unter ihr frei bleiben (Sperrfläche laut Datenblatt).',
      'Die Stützkondensatoren dicht an den 3V3-Pin; das Modul zieht beim Senden kurz bis 0,5 A.',
      'IO2, IO8 und IO9 legen beim Start die Betriebsart fest: IO2 und IO8 liegen über 10 kΩ an 3,3 V, IO9 am BOOT-Taster.',
      'Programmieren über USB: BOOT halten, RESET kurz drücken. IO18/IO19 sind damit belegt.'
    ]
  },
  // ESP-12F: Ai-Thinker Produktblatt V1 (2018), gelesen 25.12.2026 – Pinfolge 1 RST … 8 VCC, 9 GND … 16 TXD wie im Symbol; 3,0–3,6 V, Quelle über 500 mA, ADC 0–1 V
  {
    id: 'esp8266', title: 'ESP8266 Grundbeschaltung (ESP-12F)', descr: 'Modul ESP-12F mit Stützkondensatoren, Pull-ups an EN, RST, GPIO0 und GPIO2, Pull-down an GPIO15, Boot- und Reset-Taster; programmiert wird über UART0.',
    parts: [
      // ohne LCSC-Nummer: nicht gegen das Sortiment geprüft
      { key: 'U', symbol: 'RF_Module:ESP-12F', value: 'ESP-12F', footprint: 'RF_Module:ESP-12E', lcsc: 'C82891', at: [0, 0], board: [0, 0, 0] },
      { key: 'R1', symbol: 'Device:R', value: '10k', footprint: R, lcsc: 'C25804', at: [-14, 0], board: [-11.5, 1.7, 90] },
      { key: 'R2', symbol: 'Device:R', value: '10k', footprint: R, lcsc: 'C25804', at: [-18, 0], board: [-11.5, 5.1, 90] },
      { key: 'C1', symbol: 'Device:C', value: '100n', footprint: C6, lcsc: 'C14663', at: [-22, 0], board: [-11.5, 8.5, 90] },
      { key: 'C2', symbol: 'Device:C', value: '10µF/25V', footprint: C8, lcsc: 'C15850', at: [-26, 0], board: [-11.5, -5.2, 90] },
      { key: 'C3', symbol: 'Device:C', value: '100n', footprint: C6, lcsc: 'C14663', at: [-30, 0], board: [-11.5, -1.7, 90] },
      { key: 'R3', symbol: 'Device:R', value: '10k', footprint: R, lcsc: 'C25804', at: [-34, 0], board: [11.5, 5.1, 90] },
      { key: 'R4', symbol: 'Device:R', value: '10k', footprint: R, lcsc: 'C25804', at: [-38, 0], board: [11.5, 1.7, 90] },
      { key: 'R5', symbol: 'Device:R', value: '10k', footprint: R, lcsc: 'C25804', at: [-42, 0], board: [11.5, 8.5, 90] },
      { key: 'SW1', symbol: 'Switch:SW_Push', value: 'RESET', footprint: 'Button_Switch_SMD:SW_SPST_B3U-1000P', lcsc: 'C231329', at: [-18, 8], board: [-16.5, 4, 90] },
      { key: 'SW2', symbol: 'Switch:SW_Push', value: 'BOOT', footprint: 'Button_Switch_SMD:SW_SPST_B3U-1000P', lcsc: 'C231329', at: [-34, 8], board: [16.5, 5, 90] }
    ],
    nets: [
      { name: '+3V3', kind: 'power', pins: ['U.VCC', 'R1.1', 'R2.1', 'R3.1', 'R4.1', 'C2.1', 'C3.1'], descr: '3,0–3,6 V, mindestens 0,5 A' },
      { name: 'GND', kind: 'power', pins: ['U.GND', 'R5.2', 'C1.2', 'C2.2', 'C3.2', 'SW1.2', 'SW2.2'] },
      { name: 'MCU_TX', kind: 'port', pins: ['U.GPIO1/TXD'], descr: 'UART0 TX des Moduls → RX des Programmieradapters' },
      { name: 'MCU_RX', kind: 'port', pins: ['U.GPIO3/RXD'], descr: 'UART0 RX des Moduls ← TX des Programmieradapters' },
      { name: 'MCU_RST', kind: 'port', pins: ['U.~{RST}', 'R2.2', 'C1.1', 'SW1.1'], descr: 'RST: Low = Reset' },
      { name: 'MCU_BOOT', kind: 'port', pins: ['U.GPIO0', 'R3.2', 'SW2.1'], descr: 'GPIO0: Low beim Reset = Programmieren' },
      { name: 'ESP_EN', kind: 'local', pins: ['U.EN', 'R1.2'] },
      { name: 'ESP_IO2', kind: 'local', pins: ['U.GPIO2', 'R4.2'] },
      { name: 'ESP_IO15', kind: 'local', pins: ['U.GPIO15', 'R5.1'] }
    ],
    nc: ['U.CS0', 'U.MISO', 'U.GPIO9', 'U.GPIO10', 'U.MOSI', 'U.SCLK'],
    notes: [
      'Die Antenne muss über die Platinenkante ragen oder Kupfer auf allen Lagen unter ihr frei bleiben.',
      'Die Stützkondensatoren dicht an den VCC-Pin; das Modul zieht beim Senden kurz bis rund 0,5 A.',
      'Startart: GPIO0 und GPIO2 High, GPIO15 Low (Widerstände im Baustein). Die Pins CS0, MISO, GPIO9, GPIO10, MOSI und SCLK hängen am Flash und bleiben offen.',
      'Programmieren über UART0 (3,3-V-Pegel): BOOT halten, RESET kurz drücken. Der Analogeingang ADC verträgt nur 0 bis 1,0 V.'
    ]
  },
  ...(['pico', 'picow'] as const).map((id): CircuitBlock => ({
    id, title: `Raspberry Pi Pico${id === 'picow' ? ' W' : ''} (Steckmodul)`, descr: `Raspberry Pi Pico${id === 'picow' ? ' W' : ''} auf Buchsenleisten mit RESET-Taster an RUN; das Modul bringt Regler, Quarz, Flash und Micro-USB mit.`,
    parts: [
      // Steckmodul: wird von Hand gesteckt, keine LCSC-Nummer
      { key: 'U', symbol: `MCU_Module:RaspberryPi_Pico${id === 'picow' ? '_W' : ''}`, value: `Raspberry Pi Pico${id === 'picow' ? ' W' : ''}`, footprint: 'Module:RaspberryPi_Pico_Common_THT', at: [0, 0], board: [0, 0, 0] },
      { key: 'SW1', symbol: 'Switch:SW_Push', value: 'RESET', footprint: 'Button_Switch_SMD:SW_SPST_B3U-1000P', lcsc: 'C231329', at: [-20, 8], board: [23.5, 25.4, 90] }
    ],
    nets: [
      { name: '+3V3', kind: 'power', pins: ['U.3V3'], descr: '3,3 V aus dem Regler des Moduls, für die Platine höchstens 300 mA' },
      { name: 'GND', kind: 'power', pins: ['U.GND', 'SW1.2'] },
      { name: 'VSYS', kind: 'port', pins: ['U.VSYS'], descr: 'Versorgung des Moduls 1,8–5,5 V' },
      { name: 'VBUS', kind: 'power', pins: ['U.VBUS'], descr: '5 V von der Micro-USB-Buchse des Moduls' },
      { name: 'PICO_RUN', kind: 'local', pins: ['U.RUN', 'SW1.1'] }
    ],
    nc: ['U.3V3_EN', 'U.ADC_VREF', 'U.AGND'],
    notes: [
      'Das Modul sitzt auf zwei 20-poligen Buchsenleisten (Raster 2,54 mm, Reihenabstand 17,78 mm); die USB-Buchse zeigt zur Platinenkante.',
      'Der 3,3-V-Ausgang des Moduls versorgt die Platine mit höchstens rund 300 mA. Die GPIOs vertragen nur 3,3 V.',
      'VSYS (1,8–5,5 V) speist das Modul von der Platine; über eine Schottky-Diode, damit USB und Platine gleichzeitig angeschlossen sein dürfen.',
      'AGND ist auf dem Modul mit Masse verbunden und bleibt hier offen.'
    ]
  })),
  STM32_BLOCK, STM32G431_BLOCK, RP2040_BLOCK, ESP32C6_BLOCK,
  {
    id: 'atmega328', title: 'ATmega328P Grundbeschaltung (3,3 V, 8 MHz)', descr: 'ATmega328P-AU im TQFP-32 mit Stützkondensatoren, 8-MHz-Quarz, Reset-Pull-up, RESET-Taster und 6-poligem ISP-Stecker.',
    parts: [
      // ohne LCSC-Nummer am Controller: nicht gegen das Sortiment geprüft
      { key: 'U', symbol: 'MCU_Microchip_ATmega:ATmega328P-A', value: 'ATmega328P-AU', footprint: 'Package_QFP:TQFP-32_7x7mm_P0.8mm', lcsc: 'C14877', at: [0, 0], board: [0, 0, 0] },
      { key: 'C1', symbol: 'Device:C', value: '100n', footprint: C6, lcsc: 'C14663', at: [-14, -10], board: [-7.6, -2.2, 90] },
      { key: 'C2', symbol: 'Device:C', value: '100n', footprint: C6, lcsc: 'C14663', at: [-18, -10], board: [7.6, 2.2, 90] },
      { key: 'C3', symbol: 'Device:C', value: '100n', footprint: C6, lcsc: 'C14663', at: [-22, -10], board: [7.6, -2.2, 90] },
      { key: 'Y', symbol: 'Device:Crystal_GND24', value: '8MHz', footprint: 'Crystal:Crystal_SMD_3225-4Pin_3.2x2.5mm', lcsc: 'C2682775', at: [-20, 4], board: [-9, 2.6, 0] },
      { key: 'C4', symbol: 'Device:C', value: '18p', footprint: C6, lcsc: 'C1647', at: [-26, 8], board: [-12.8, 2.6, 90] },
      { key: 'C5', symbol: 'Device:C', value: '18p', footprint: C6, lcsc: 'C1647', at: [-14, 8], board: [-9, 6, 0] },
      { key: 'R1', symbol: 'Device:R', value: '10k', footprint: R, lcsc: 'C25804', at: [-26, -10], board: [-2, -7.6, 0] },
      { key: 'SW1', symbol: 'Switch:SW_Push', value: 'RESET', footprint: 'Button_Switch_SMD:SW_SPST_B3U-1000P', lcsc: 'C231329', at: [-32, -2], board: [3.5, -8.5, 0] },
      { key: 'J', symbol: 'Connector:AVR-ISP-6', value: 'ISP', footprint: 'Connector_PinHeader_2.54mm:PinHeader_2x03_P2.54mm_Vertical', at: [20, 0], board: [10.6, -3, 0] }
    ],
    nets: [
      { name: '+3V3', kind: 'power', pins: ['U.VCC', 'U.AVCC', 'C1.1', 'C2.1', 'R1.1', 'J.VCC'], descr: '3,3 V (2,7–5,5 V bei 8 MHz)' },
      { name: 'GND', kind: 'power', pins: ['U.GND', 'C1.2', 'C2.2', 'C3.2', 'C4.2', 'C5.2', 'Y.G', 'SW1.2', 'J.GND'] },
      { name: 'AVR_AREF', kind: 'local', pins: ['U.AREF', 'C3.1'] },
      { name: 'AVR_XTAL1', kind: 'local', pins: ['U.XTAL1/PB6', 'Y.1', 'C4.1'] },
      { name: 'AVR_XTAL2', kind: 'local', pins: ['U.XTAL2/PB7', 'Y.3', 'C5.1'] },
      { name: 'AVR_RESET', kind: 'local', pins: ['U.~{RESET}/PC6', 'R1.2', 'SW1.1', 'J.~{RST}'] },
      { name: 'ISP_MOSI', kind: 'local', pins: ['U.PB3', 'J.MOSI'] },
      { name: 'ISP_MISO', kind: 'local', pins: ['U.PB4', 'J.MISO'] },
      { name: 'ISP_SCK', kind: 'local', pins: ['U.PB5', 'J.SCK'] }
    ],
    notes: [
      'Betrieb an 3,3 V mit 8 MHz (wie Arduino Pro Mini 3,3 V); 16 MHz sind laut Datenblatt erst ab rund 3,8 V zulässig (bei 3,3 V höchstens rund 13 MHz).',
      'Ab Werk läuft der Chip mit dem internen Oszillator (1 MHz): die Fuses über ISP einmal auf den externen Quarz stellen.',
      'ISP-Stecker 2 × 3 (1 MISO, 2 VCC, 3 SCK, 4 MOSI, 5 RESET, 6 GND): Programmiergerät auf 3,3 V stellen.',
      'Je 100 nF dicht an VCC und AVCC, 100 nF an AREF; Quarz und Lastkondensatoren dicht an XTAL1/XTAL2, darunter Masse.'
    ]
  },
  {
    id: 'led', title: 'Status-LED', descr: 'LED mit Vorwiderstand gegen Masse, geschaltet von einem Signal mit 3,3 V.',
    parts: [
      { key: 'R', symbol: 'Device:R', value: '1k', footprint: R, lcsc: 'C21190', at: [0, 0], board: [0, 0, 0] },
      { key: 'D', symbol: 'Device:LED', value: 'rot', footprint: 'LED_SMD:LED_0603_1608Metric', lcsc: 'C2286', at: [6, 0], board: [3.2, 0, 0] }
    ],
    nets: [
      { name: 'LED', kind: 'port', pins: ['R.1'], descr: 'Signal, LED leuchtet bei High' },
      { name: 'LED_A', kind: 'local', pins: ['R.2', 'D.A'] },
      { name: 'GND', kind: 'power', pins: ['D.K'] }
    ],
    notes: ['1 kΩ ergibt an 3,3 V etwa 1,3 mA – für eine Anzeige reicht das; für mehr Helligkeit 330 Ω.']
  },
  {
    id: 'i2c', title: 'I²C-Pull-ups', descr: 'Zwei 4,7-kΩ-Widerstände von SDA und SCL nach 3,3 V.',
    parts: [
      { key: 'R1', symbol: 'Device:R', value: '4k7', footprint: R, lcsc: 'C23162', at: [0, 0], board: [0, 0, 90] },
      { key: 'R2', symbol: 'Device:R', value: '4k7', footprint: R, lcsc: 'C23162', at: [4, 0], board: [1.8, 0, 90] }
    ],
    nets: [
      { name: '+3V3', kind: 'power', pins: ['R1.1', 'R2.1'] },
      { name: 'SDA', kind: 'port', pins: ['R1.2'] },
      { name: 'SCL', kind: 'port', pins: ['R2.2'] }
    ],
    notes: ['Nur einmal je Bus bestücken. Bei langen Leitungen oder 400 kHz eher 2,2 kΩ.']
  },
  {
    id: 'buck5v', title: '5 V Abwärtsregler (AP63205, 2 A)', descr: 'Schaltregler von 5,5–32 V auf feste 5 V, z. B. für Servos, LED-Streifen oder einen nachgeschalteten 3,3-V-Regler.',
    parts: [
      { key: 'U', symbol: 'Regulator_Switching:AP63205WU', value: 'AP63205WU', footprint: 'Package_TO_SOT_SMD:TSOT-23-6', lcsc: 'C2071056', at: [0, 0], board: [0, 0, 0] },
      { key: 'C1', symbol: 'Device:C', value: '10µF/50V', footprint: C12, lcsc: 'C138687', at: [-10, 0], board: [-4.7, 0, 90] },
      { key: 'C2', symbol: 'Device:C', value: '100n', footprint: C6, lcsc: 'C14663', at: [10, 0], board: [0.5, -3, 0] },
      { key: 'L', symbol: 'Device:L', value: '4,7µH', footprint: 'Inductor_SMD:L_Cenker_CKCS5040', lcsc: 'C354606', at: [14, 0], board: [6, -1, 0] },
      { key: 'C3', symbol: 'Device:C', value: '22µF/25V', footprint: C8, lcsc: 'C45783', at: [18, 0], board: [11.5, -2, 90] },
      { key: 'C4', symbol: 'Device:C', value: '22µF/25V', footprint: C8, lcsc: 'C45783', at: [22, 0], board: [11.5, 1.5, 90] }
    ],
    nets: [
      { name: 'VIN', kind: 'power', pins: ['U.IN', 'U.EN', 'C1.1'], descr: 'Eingang 5,5–32 V' },
      { name: '+5V', kind: 'power', pins: ['U.FB', 'L.2', 'C3.1', 'C4.1'], descr: 'Ausgang 5 V' },
      { name: 'GND', kind: 'power', pins: ['U.GND', 'C1.2', 'C3.2', 'C4.2'] },
      { name: 'SW', kind: 'local', pins: ['U.SW', 'L.1', 'C2.2'] },
      { name: 'BST', kind: 'local', pins: ['U.BST', 'C2.1'] }
    ],
    notes: [
      'Eingangskondensator unmittelbar an IN und GND; das Netz SW kurz und kompakt halten.',
      'Die Eingangsspannung muss rund 0,5 V über 5 V liegen, sonst folgt der Ausgang dem Eingang.',
      'Spule 4,7 µH, wie im AP63205-Datenblatt für 5 V empfohlen: Nennstrom mindestens 2,7 A (35 % über dem Laststrom), Sättigungsstrom mindestens 3 A. Die 22-µF-Kondensatoren mit 10 V oder mehr wählen (Kapazitätsverlust unter Gleichspannung).'
    ]
  },
  {
    id: 'revpol', title: 'Verpolschutz (P-Kanal-MOSFET)', descr: 'P-Kanal-MOSFET in der Plusleitung: bei richtiger Polung voll durchgeschaltet (kaum Verlust), bei Verpolung gesperrt.',
    parts: [
      { key: 'Q', symbol: 'Transistor_FET:AO3401A', value: 'AO3401A', footprint: 'Package_TO_SOT_SMD:SOT-23', lcsc: 'C15127', at: [0, 0], board: [0, 0, 0] },
      { key: 'R', symbol: 'Device:R', value: '10k', footprint: R, lcsc: 'C25804', at: [-6, 4], board: [-3.5, 0, 90] }
    ],
    nets: [
      { name: 'VIN_RAW', kind: 'port', pins: ['Q.D'], descr: 'Eingang vom Stecker' },
      { name: 'VIN', kind: 'power', pins: ['Q.S'], descr: 'geschützte Versorgung' },
      { name: 'GATE', kind: 'local', pins: ['Q.G', 'R.1'] },
      { name: 'GND', kind: 'power', pins: ['R.2'] }
    ],
    notes: [
      'Drain zeigt zum Stecker, Source zur Schaltung – die Body-Diode leitet beim Einschalten, danach schaltet der MOSFET durch.',
      'Der AO3401A verträgt höchstens ±12 V zwischen Gate und Source: nur bis 12 V Eingang. Darüber eine Z-Diode (10 V) von Gate nach Source ergänzen und R auf 47 kΩ erhöhen.',
      'Bis etwa 3 A; Verlust = I² × 50 mΩ. Für mehr Strom einen MOSFET im größeren Gehäuse (z. B. DPAK) nehmen.'
    ]
  },
  {
    id: 'lowside', title: 'Lastschalter mit Freilaufdiode (N-MOSFET)', descr: 'Schaltet Relais, Magnetventil, Motor oder LED-Streifen gegen Masse; Ansteuerung direkt vom 3,3-V-Pin.',
    parts: [
      { key: 'Q', symbol: 'Transistor_FET:AO3400A', value: 'AO3400A', footprint: 'Package_TO_SOT_SMD:SOT-23', lcsc: 'C20917', at: [0, 0], board: [0, 0, 0] },
      { key: 'R1', symbol: 'Device:R', value: '100', footprint: R, lcsc: 'C22775', at: [-10, -1], rot: 90, board: [-4, 0, 90] },
      { key: 'R2', symbol: 'Device:R', value: '4k7', footprint: R, lcsc: 'C23162', at: [-6, 4], board: [-6, 0, 90] },
      { key: 'D', symbol: 'Diode:SS14', value: 'SS14', footprint: 'Diode_SMD:D_SMA', lcsc: 'C2480', at: [4, -6], rot: 90, board: [0, -4.5, 0] }
    ],
    nets: [
      { name: 'SW_IN', kind: 'port', pins: ['R1.1'], descr: 'Steuersignal (High = ein)' },
      { name: 'GATE', kind: 'local', pins: ['R1.2', 'R2.1', 'Q.G'] },
      { name: 'GND', kind: 'power', pins: ['Q.S', 'R2.2'] },
      { name: 'LOAD_N', kind: 'port', pins: ['Q.D', 'D.A'], descr: 'Minus der Last' },
      { name: 'V_LOAD', kind: 'port', pins: ['D.K'], descr: 'Plus der Last (bis 30 V)' }
    ],
    notes: [
      'Die Freilaufdiode gehört direkt an die Last bzw. an deren Anschlussklemme – sie fängt die Abschaltspitze von Spulen ab.',
      'Der 4,7-kΩ-Widerstand hält den MOSFET aus, solange der Mikrocontroller startet – auch gegen einen internen Pull-up.',
      'AO3400A: bis etwa 3 A im SOT-23 bei 2,5–4,5 V Ansteuerung; Leiterbahnen für LOAD_N und V_LOAD nach Strom auslegen.'
    ]
  },
  {
    id: 'lipo', title: 'Li-Ion-Laderegler (MCP73831, 500 mA)', descr: 'Lädt eine Li-Ion-/LiPo-Zelle aus 5 V; Lade-LED zeigt den Ladevorgang an.',
    parts: [
      { key: 'U', symbol: 'Battery_Management:MCP73831-2-OT', value: 'MCP73831-2-OT', footprint: 'Package_TO_SOT_SMD:SOT-23-5', lcsc: 'C424093', at: [0, 0], board: [0, 0, 0] },
      { key: 'C1', symbol: 'Device:C', value: '10µF/25V', footprint: C8, lcsc: 'C15850', at: [-10, 2], board: [-3.6, 0, 90] },
      { key: 'C2', symbol: 'Device:C', value: '10µF/25V', footprint: C8, lcsc: 'C15850', at: [10, 2], board: [3.6, 0, 90] },
      { key: 'R1', symbol: 'Device:R', value: '2k', footprint: R, lcsc: 'C22975', at: [6, 6], board: [0, 3, 0] },
      { key: 'R2', symbol: 'Device:R', value: '1k', footprint: R, lcsc: 'C21190', at: [-14, 2], board: [-2, -3, 0] },
      { key: 'D', symbol: 'Device:LED', value: 'rot', footprint: 'LED_SMD:LED_0603_1608Metric', lcsc: 'C2286', at: [-14, 8], rot: 90, board: [2, -3, 0] }
    ],
    nets: [
      { name: 'VBUS', kind: 'power', pins: ['U.V_{DD}', 'C1.1', 'R2.1'], descr: 'Eingang 5 V' },
      { name: 'VBAT', kind: 'power', pins: ['U.V_{BAT}', 'C2.1'], descr: 'Pluspol der Zelle' },
      { name: 'GND', kind: 'power', pins: ['U.V_{SS}', 'C1.2', 'C2.2', 'R1.2'] },
      { name: 'PROG', kind: 'local', pins: ['U.PROG', 'R1.1'] },
      { name: 'STAT', kind: 'local', pins: ['U.STAT', 'D.K'] },
      { name: 'CHG_LED', kind: 'local', pins: ['R2.2', 'D.A'] }
    ],
    notes: [
      'Ladestrom = 1000 V / R_PROG: 2 kΩ ergeben 500 mA. Nicht mehr als 1 C der Zelle laden (500 mAh → höchstens 500 mA).',
      'Verlust bis (5 V − 3 V) × 0,5 A = 1 W im SOT-23 – Kupferfläche an den Pins, sonst regelt der Baustein thermisch zurück.',
      'Ladeschlussspannung 4,2 V. Die Zelle braucht einen eigenen Tiefentladeschutz, falls ihr keiner eingebaut ist.'
    ]
  },
  {
    id: 'motor', title: 'Motortreiber (DRV8833, 2 × 1,5 A)', descr: 'Zwei H-Brücken für zwei DC-Motoren oder einen bipolaren Schrittmotor, 2,7–10,8 V.',
    parts: [
      { key: 'U', symbol: 'Driver_Motor:DRV8833PWP', value: 'DRV8833PWP', footprint: 'Package_SO:HTSSOP-16-1EP_4.4x5mm_P0.65mm_EP3.4x5mm_Mask2.46x2.31mm_ThermalVias', lcsc: 'C50506', at: [0, 0], board: [0, 0, 0] },
      { key: 'C1', symbol: 'Device:C', value: '10µF/25V', footprint: C8, lcsc: 'C15850', at: [-12, 0], board: [-5, 0, 90] },
      { key: 'C2', symbol: 'Device:C', value: '100n', footprint: C6, lcsc: 'C14663', at: [-16, 0], board: [-7, 0, 90] },
      { key: 'C3', symbol: 'Device:C', value: '2,2µF', footprint: C6, lcsc: 'C23630', at: [12, 0], board: [5, 0, 90] },
      { key: 'C4', symbol: 'Device:C', value: '10n', footprint: C6, lcsc: 'C57112', at: [16, 0], board: [7, 0, 90] }
    ],
    nets: [
      { name: 'VMOT', kind: 'power', pins: ['U.VM', 'C1.1', 'C2.1', 'C4.2'], descr: 'Motorspannung 2,7–10,8 V' },
      { name: 'GND', kind: 'power', pins: ['U.GND', 'U.AISEN', 'U.BISEN', 'C1.2', 'C2.2', 'C3.2'] },
      { name: 'VCP', kind: 'local', pins: ['U.VCP', 'C4.1'] },
      { name: 'VINT', kind: 'local', pins: ['U.VINT', 'C3.1'] },
      { name: 'AIN1', kind: 'port', pins: ['U.AIN1'] }, { name: 'AIN2', kind: 'port', pins: ['U.AIN2'] },
      { name: 'BIN1', kind: 'port', pins: ['U.BIN1'] }, { name: 'BIN2', kind: 'port', pins: ['U.BIN2'] },
      { name: 'AOUT1', kind: 'port', pins: ['U.AOUT1'] }, { name: 'AOUT2', kind: 'port', pins: ['U.AOUT2'] },
      { name: 'BOUT1', kind: 'port', pins: ['U.BOUT1'] }, { name: 'BOUT2', kind: 'port', pins: ['U.BOUT2'] },
      { name: 'MOT_SLEEP', kind: 'port', pins: ['U.~{SLEEP}'], descr: 'High = Treiber an (intern nach Masse gezogen)' },
      { name: 'MOT_FAULT', kind: 'port', pins: ['U.~{FAULT}'], descr: 'Open-Drain, Pull-up am Mikrocontroller' }
    ],
    notes: [
      'Das Wärmepad unter dem Gehäuse flächig mit Masse verbinden (Vias zur Unterseite) – darüber geht fast die ganze Wärme ab.',
      'Die Eingänge vertragen 3,3 V und 5 V; PWM auf AIN/BIN regelt die Drehzahl.',
      'AISEN/BISEN liegen hier direkt an Masse (ohne Strombegrenzung). Für Strombegrenzung je einen Messwiderstand gegen Masse einsetzen.',
      'Motorleitungen (AOUT/BOUT, VMOT, GND) breit führen; 10 µF direkt an VM.'
    ]
  },
  {
    id: 'usbuart', title: 'USB-Seriell-Wandler (CH340C)', descr: 'USB auf UART mit eingebautem Takt (kein Quarz nötig), versorgt aus 5 V; DTR/RTS für automatischen Reset.',
    parts: [
      { key: 'U', symbol: 'Interface_USB:CH340C', value: 'CH340C', footprint: 'Package_SO:SOIC-16_3.9x9.9mm_P1.27mm', lcsc: 'C84681', at: [0, 0], board: [0, 0, 0] },
      { key: 'C1', symbol: 'Device:C', value: '100n', footprint: C6, lcsc: 'C14663', at: [-12, 0], board: [-4.6, -2, 90] },
      { key: 'C2', symbol: 'Device:C', value: '100n', footprint: C6, lcsc: 'C14663', at: [-16, 0], board: [-4.6, 2, 90] }
    ],
    nets: [
      { name: 'VBUS', kind: 'power', pins: ['U.VCC', 'C1.1'], descr: '5 V vom USB' },
      { name: 'GND', kind: 'power', pins: ['U.GND', 'C1.2', 'C2.2'] },
      { name: 'V3', kind: 'local', pins: ['U.V3', 'C2.1'] },
      { name: 'USB_DP', kind: 'port', pins: ['U.UD+'] },
      { name: 'USB_DM', kind: 'port', pins: ['U.UD-'] },
      { name: 'MCU_RX', kind: 'port', pins: ['U.TXD'], descr: 'an RX des Mikrocontrollers' },
      { name: 'MCU_TX', kind: 'port', pins: ['U.RXD'], descr: 'an TX des Mikrocontrollers' },
      { name: 'DTR', kind: 'port', pins: ['U.~{DTR}'] },
      { name: 'RTS', kind: 'port', pins: ['U.~{RTS}'] }
    ],
    nc: ['U.NC', 'U.~{CTS}', 'U.~{DSR}', 'U.~{RI}', 'U.~{DCD}', 'U.R232'],
    notes: [
      'Bei 5 V Versorgung bekommt V3 nur einen 100-nF-Kondensator nach Masse; bei 3,3 V Versorgung V3 mit VCC verbinden.',
      'Mit 5 V Versorgung haben TXD/RXD 5-V-Pegel – für einen 3,3-V-Mikrocontroller den CH340C aus 3,3 V versorgen.',
      'D+ und D− als Paar kurz und gleich lang zur Buchse führen.'
    ]
  },
  {
    id: 'can', title: 'CAN-Bus 3,3 V (SN65HVD230)', descr: 'CAN-Transceiver für 3,3-V-Mikrocontroller mit CAN-Controller (z. B. TWAI des ESP32-S3) mit zuschaltbarem 120-Ω-Abschluss.',
    parts: [
      { key: 'U', symbol: 'Interface_CAN_LIN:SN65HVD230', value: 'SN65HVD230', footprint: 'Package_SO:SOIC-8_3.9x4.9mm_P1.27mm', lcsc: 'C12084', at: [0, 0], board: [0, 0, 0] },
      { key: 'C', symbol: 'Device:C', value: '100n', footprint: C6, lcsc: 'C14663', at: [-10, 2], board: [-4.6, 0, 90] },
      { key: 'R', symbol: 'Device:R', value: '120', footprint: R, lcsc: 'C22787', at: [10, 2], board: [4.6, 0, 90] },
      // Lötbrücke statt Bestückungsvariante: Der Abschluss gehört nur an die beiden Busenden
      { key: 'JP', symbol: 'Jumper:SolderJumper_2_Open', value: '120R', footprint: 'Jumper:SolderJumper-2_P1.3mm_Open_RoundedPad1.0x1.5mm', at: [14, 2], board: [7.4, 0, 90] }
    ],
    nets: [
      { name: '+3V3', kind: 'power', pins: ['U.VCC', 'C.1'] },
      { name: 'GND', kind: 'power', pins: ['U.GND', 'U.Rs', 'C.2'] },
      { name: 'CAN_TX', kind: 'port', pins: ['U.D'], descr: 'vom TX-Pin des Mikrocontrollers' },
      { name: 'CAN_RX', kind: 'port', pins: ['U.R'], descr: 'zum RX-Pin des Mikrocontrollers' },
      { name: 'CANH', kind: 'port', pins: ['U.CANH', 'R.1'] },
      { name: 'CANL', kind: 'port', pins: ['U.CANL', 'JP.2'] },
      { name: 'CAN_TERM', kind: 'local', pins: ['R.2', 'JP.1'] }
    ],
    nc: ['U.Vref'],
    notes: [
      'Abschluss 120 Ω über die Lötbrücke „120R": ab Werk offen, nur an den beiden Enden des Busses schließen.',
      'CANH und CANL als Paar eng nebeneinander führen (Differenzsignal).',
      'Rs an Masse = volle Flankensteilheit (bis 1 Mbit/s). Über 10–100 kΩ nach Masse werden die Flanken langsamer und die Abstrahlung geringer.'
    ]
  },
  // SP3485: Exar SP3485 Rev. 1.0.0 (06/2012), gelesen 25.12.2026 – Pins 1 RO, 2 RE, 3 DE, 4 DI, 5 GND, 6 A, 7 B, 8 VCC; 3,3 V ±5 %, höchstens 6 V, Bus ±15 V
  {
    id: 'rs485', title: 'RS-485 3,3 V (SP3485)', descr: 'Halbduplex-Transceiver für Modbus und lange Leitungen, Senderichtung über ein Signal.',
    parts: [
      { key: 'U', symbol: 'Interface_UART:SP3485EN', value: 'SP3485EN', footprint: 'Package_SO:SOIC-8_3.9x4.9mm_P1.27mm', lcsc: 'C8963', at: [0, 0], board: [0, 0, 0] },
      { key: 'C', symbol: 'Device:C', value: '100n', footprint: C6, lcsc: 'C14663', at: [-10, 2], board: [-4.6, 0, 90] },
      { key: 'R', symbol: 'Device:R', value: '120', footprint: R, lcsc: 'C22787', at: [10, 2], board: [4.6, 0, 90] },
      { key: 'JP', symbol: 'Jumper:SolderJumper_2_Open', value: '120R', footprint: 'Jumper:SolderJumper-2_P1.3mm_Open_RoundedPad1.0x1.5mm', at: [14, 2], board: [7.4, 0, 90] },
      { key: 'R2', symbol: 'Device:R', value: '10k', footprint: R, lcsc: 'C25804', at: [-14, 6], board: [-4.6, -3.6, 0] },
      { key: 'R3', symbol: 'Device:R', value: '10k', footprint: R, lcsc: 'C25804', at: [-18, 6], board: [-1, -3.6, 0] }
    ],
    nets: [
      { name: '+3V3', kind: 'power', pins: ['U.VCC', 'C.1', 'R3.1'] },
      { name: 'GND', kind: 'power', pins: ['U.GND', 'C.2', 'R2.2'] },
      { name: 'RS485_RX', kind: 'port', pins: ['U.RO', 'R3.2'], descr: 'zum RX-Pin des Mikrocontrollers' },
      { name: 'RS485_TX', kind: 'port', pins: ['U.DI'], descr: 'vom TX-Pin des Mikrocontrollers' },
      { name: 'RS485_DE', kind: 'port', pins: ['U.DE', 'U.~{RE}', 'R2.1'], descr: 'High = senden, Low = empfangen' },
      { name: 'RS485_A', kind: 'port', pins: ['U.A', 'R.1'] },
      { name: 'RS485_B', kind: 'port', pins: ['U.B', 'JP.2'] },
      { name: 'RS485_TERM', kind: 'local', pins: ['R.2', 'JP.1'] }
    ],
    notes: [
      'Abschluss 120 Ω über die Lötbrücke „120R": ab Werk offen, nur an den beiden Enden des Busses schließen.',
      '10 kΩ an DE und /RE halten den Treiber aus, solange der Mikrocontroller startet – sonst stört die Platine den Bus. 10 kΩ an RO halten den Empfangseingang des Mikrocontrollers auf High, solange der Empfänger abgeschaltet ist (beim Senden).',
      'A und B als Paar führen; bei Leitungen nach außen TVS-Dioden (z. B. SM712) an den Stecker setzen.',
      'Ruhepegel: Sendet niemand, ist ein abgeschlossener Bus undefiniert. An genau einer Stelle des Busses (meist am Master) gehören 680 Ω von A nach 3,3 V und von B nach Masse dazu – hier nicht bestückt.'
    ]
  },
  {
    id: 'crystal', title: 'Quarz mit Lastkondensatoren', descr: 'Quarz im 3225-Gehäuse mit zwei Lastkondensatoren für den Takteingang eines Mikrocontrollers.',
    parts: [
      { key: 'Y', symbol: 'Device:Crystal_GND24', value: '8MHz', footprint: 'Crystal:Crystal_SMD_3225-4Pin_3.2x2.5mm', lcsc: 'C2682775', at: [0, 0], board: [0, 0, 0] },
      { key: 'C1', symbol: 'Device:C', value: '18p', footprint: C6, lcsc: 'C1647', at: [-6, 4], board: [-3.4, 0, 90] },
      { key: 'C2', symbol: 'Device:C', value: '18p', footprint: C6, lcsc: 'C1647', at: [6, 4], board: [3.4, 0, 90] }
    ],
    nets: [
      { name: 'OSC_IN', kind: 'port', pins: ['Y.1', 'C1.1'] },
      { name: 'OSC_OUT', kind: 'port', pins: ['Y.3', 'C2.1'] },
      { name: 'GND', kind: 'power', pins: ['Y.G', 'C1.2', 'C2.2'] }
    ],
    notes: [
      'Lastkondensatoren: C = 2 × (CL − Cstreu) mit CL aus dem Quarz-Datenblatt und Cstreu ≈ 3 pF (Pins und Leiterbahnen). Der vorgesehene Quarz X32258MOB4SI hat CL = 12 pF, also 18 pF; ein Quarz mit anderem CL braucht andere Kondensatoren.',
      'Quarz so dicht wie möglich an die Takt-Pins, darunter durchgehende Masse, keine anderen Signale dazwischen.'
    ]
  }
]

export const blockById = (id: string) => BLOCKS.find(b => b.id === id)
/** Symbole, die für einen Baustein aus der Bibliothek geladen sein müssen. */
export const blockSymbols = (b: CircuitBlock) => [...new Set(b.parts.map(p => p.symbol))]
/** Netze, die der Nutzer beim Einsetzen umbenennen kann (Versorgung und Anschlüsse). */
export const blockPorts = (b: CircuitBlock) => b.nets.filter(n => n.kind !== 'local')

/** Zusatzangaben eines Bausteinteils: Bestellnummer, dazu Herstellernummer und Hersteller aus der Teiletabelle */
const propsOf = ({ lcsc, mpn }: BlockPart): { props?: Record<string, string> } => { const m = lcsc ? PART_META[lcsc] : undefined; if (!lcsc && mpn) return { props: { MPN: mpn[0], Manufacturer: mpn[1] } }; return lcsc ? { props: { LCSC: lcsc, ...(m ? { MPN: m.mpn, Manufacturer: m.maker } : {}) } } : {} }

export interface InsertResult { sch: Schematic; refs: Record<string, string>; nets: Record<string, string>; box: [number, number, number, number] }
const G = 2.54
const r2 = (v: number) => Math.round(v * 100) / 100

function build(s0: Schematic, block: CircuitBlock, defs: Map<string, LibSymbol>, origin: Vec2, names: Record<string, string>, taken?: Iterable<string>): InsertResult {
  let s = s0
  const refs: Record<string, string> = {}, index: Record<string, number> = {}
  for (const p of block.parts) {
    const def = defs.get(p.symbol)
    if (!def) throw new Error(`Symbol ${p.symbol} fehlt in der Bibliothek.`)
    if (def.units > 1) throw new Error(`Symbol ${p.symbol} hat mehrere Teile – in Bausteinen nicht unterstützt.`)
    s = addSymbol(s, p.symbol, def, { x: origin.x + p.at[0] * G, y: origin.y + p.at[1] * G }, { rot: p.rot ?? 0, value: p.value, footprint: p.footprint, taken })
    const i = s.symbols.length - 1
    index[p.key] = i; refs[p.key] = s.symbols[i].ref
  }
  const group = `${block.id}:${refs[block.parts[0].key]}`
  s = { ...s, symbols: s.symbols.map((y, i) => { const p = block.parts.find(q => index[q.key] === i); return p ? { ...y, ...propsOf(p), place: { group, x: p.board[0], y: p.board[1], rot: p.board[2] } } : y }) }
  /** Pins zu „Schlüssel.Name" – gleiche Punkte nur einmal. */
  const pinsOf = (spec: string) => {
    const cut = spec.indexOf('.'), key = spec.slice(0, cut), want = spec.slice(cut + 1), i = index[key]
    if (i === undefined) throw new Error(`Baustein ${block.id}: Bauteil ${key} gibt es nicht.`)
    const y = s.symbols[i], all = symbolPins(s, y)
    let hit = all.filter(q => q.pin.name === want)
    if (!hit.length) hit = all.filter(q => q.pin.num === want)
    if (!hit.length) throw new Error(`Baustein ${block.id}: ${y.def} hat keinen Pin „${want}".`)
    const seen = new Set<string>()
    return hit.filter(q => { const k = q.at.x + ':' + q.at.y; if (seen.has(k)) return false; seen.add(k); return true }).map(q => {
      const e = toSheet(y, pinEnd(q.pin)), dx = Math.sign(Math.round((q.at.x - e.x) * 100)), dy = Math.sign(Math.round((q.at.y - e.y) * 100))
      return { at: q.at, dir: dx || dy ? { x: dx, y: dy } : { x: 0, y: -1 } }
    })
  }
  for (const n of block.nets) {
    const name = names[n.name]
    for (const spec of n.pins) for (const p of pinsOf(spec)) {
      const end = { x: r2(p.at.x + p.dir.x * G), y: r2(p.at.y + p.dir.y * G) }
      s = addWires(s, [p.at, end])
      if (n.kind === 'power') {
        // Symbol so drehen, dass es vom Pin weg zeigt (Masse zeigt von Haus aus nach unten, Versorgung nach oben)
        let d = powerKey(name) === 'power:GND' ? { x: 0, y: 1 } : { x: 0, y: -1 }, rot = 0
        while ((d.x !== p.dir.x || d.y !== p.dir.y) && rot < 360) { d = { x: d.y, y: -d.x }; rot += 90 }
        s = addPower(s, name, end, rot % 360)
      } else s = addLabel(s, end, name)
    }
  }
  for (const spec of block.nc ?? []) for (const p of pinsOf(spec)) s = toggleNc(s, p.at)
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (let i = s0.symbols.length; i < s.symbols.length; i++) { const b = symbolBox(s, s.symbols[i]); x0 = Math.min(x0, b[0]); y0 = Math.min(y0, b[1]); x1 = Math.max(x1, b[2]); y1 = Math.max(y1, b[3]) }
  return { sch: s, refs, nets: names, box: [x0, y0, x1, y1] }
}

/**
 * Setzt einen Baustein in den Schaltplan – unter das, was schon da ist. defs: geladene Symbole je „Bibliothek:Name".
 * rename: andere Namen für Versorgung und Anschlüsse (z. B. { '+5V': 'VBUS' }). Interne Netze bekommen bei Bedarf eine
 * laufende Nummer, damit ein zweiter Baustein der gleichen Art nicht mit dem ersten verbunden wird.
 */
export function insertBlock(s: Schematic, block: CircuitBlock, defs: Map<string, LibSymbol>, rename: Record<string, string> = {}, board?: { taken?: Iterable<string>; nets?: Iterable<string> }): InsertResult {
  // Bauteile und Netze, die nur auf der Platine stehen (eingelesene Platine ohne Schaltplan), sind ebenfalls belegt: Sonst übernähme
  // „Auf die Platine" deren R1 und hängte ihn an andere Netze
  const taken = board?.taken ? [...board.taken] : undefined
  const used = new Set([...buildNetlist(s).nets.filter(n => n.named).map(n => n.name), ...(board?.nets ?? [])].map(n => n.toUpperCase()))
  const names: Record<string, string> = {}
  for (const n of block.nets) {
    const want = (rename[n.name] ?? '').trim() || n.name
    if (n.kind !== 'local') { names[n.name] = want; continue }
    let name = want, k = 2
    while (used.has(name.toUpperCase())) name = `${want}_${k++}`
    names[n.name] = name
  }
  const dup = Object.values(names).map(n => n.toUpperCase()).filter((n, i, a) => a.indexOf(n) !== i)
  if (dup.length) throw new Error(`Zwei Netze des Bausteins hätten denselben Namen (${dup[0]}) und wären damit verbunden.`)
  const probe = build(s, block, defs, { x: 0, y: 0 }, names, taken)
  // Neben den zuletzt eingesetzten Baustein, solange die Reihe auf ein Querblatt passt; sonst eine neue Reihe darunter
  const row = rowSpot(s, probe.sch)
  let bottom = 20.32
  for (const y of s.symbols) bottom = Math.max(bottom, symbolBox(s, y)[3] + 15.24)
  for (const l of s.labels) bottom = Math.max(bottom, l.at.y + 10.16)
  const origin = snapGrid(row ?? { x: 30.48 - probe.box[0], y: bottom - probe.box[1] }, G)
  const res = build(s, block, defs, origin, names, taken)
  check(res, block, s)
  return res
}

/** Breite einer Reihe von Bausteinen (mm); ein Name am Leitungsende kann so weit nach links oder rechts reichen */
const ROW_W = 380, LABEL_W = 26
/** Verschiebung für den Baustein next (seine Teile stehen am Ende, gebaut am Nullpunkt), damit er rechts in die letzte Reihe passt; undefined = passt nicht */
function rowSpot(s: Schematic, next: Schematic): Vec2 | undefined {
  // Der letzte Baustein reicht von seinem ersten Bauteil bis zum Ende der Liste (dahinter stehen nur seine Versorgungssymbole)
  const group = [...s.symbols].reverse().find(y => y.place?.group)?.place?.group; if (!group) return undefined
  const top = (sch: Schematic, from: number) => Math.min(...sch.symbols.slice(from).map(y => symbolBox(sch, y)[1]))
  const rowTop = top(s, s.symbols.findIndex(y => y.place?.group === group)), low = rowTop - 8
  const span = (sch: Schematic, ns: number, nl: number, nw: number, from: number): [number, number] => {
    let a = Infinity, b = -Infinity; const add = (x0: number, x1: number) => { a = Math.min(a, x0); b = Math.max(b, x1) }
    for (const y of sch.symbols.slice(ns)) { const q = symbolBox(sch, y); if (q[3] > from) add(q[0], q[2]) }
    for (const l of sch.labels.slice(nl)) if (l.at.y > from) add(l.at.x - LABEL_W, l.at.x + LABEL_W)
    for (const w of sch.wires.slice(nw)) if (Math.max(w.a.y, w.b.y) > from) add(Math.min(w.a.x, w.b.x), Math.max(w.a.x, w.b.x))
    return [a, b]
  }
  const [, right] = span(s, 0, 0, 0, low), [l, r] = span(next, s.symbols.length, s.labels.length, s.wires.length, -Infinity), x = right + 5.08 - l
  return Number.isFinite(x) && x + r <= ROW_W ? { x, y: rowTop - top(next, s.symbols.length) } : undefined
}

/** Gegenprobe: Jedes Netz des Bausteins enthält genau die vorgesehenen Pins (keine versehentlich berührten Stichleitungen). */
function check(res: InsertResult, block: CircuitBlock, before: Schematic) {
  const nl = buildNetlist(res.sch), own = new Set(Object.values(res.refs))
  const first = before.symbols.length
  for (const n of block.nets) {
    const name = res.nets[n.name]
    const want = new Set<string>()
    for (const spec of n.pins) {
      const cut = spec.indexOf('.'), key = spec.slice(0, cut), pin = spec.slice(cut + 1)
      const i = res.sch.symbols.findIndex((y, k) => k >= first && y.ref === res.refs[key]), y = res.sch.symbols[i]
      const all = symbolPins(res.sch, y)
      const hit = all.some(q => q.pin.name === pin) ? all.filter(q => q.pin.name === pin) : all.filter(q => q.pin.num === pin)
      // Pins, die im Symbol am selben Punkt liegen (gestapelt), gehören mit dazu
      for (const h of hit) for (const q of all) if (q.at.x === h.at.x && q.at.y === h.at.y) want.add(y.ref + ':' + q.pin.num)
    }
    const got = new Set((nl.nets.find(x => x.name.toUpperCase() === name.toUpperCase())?.pins ?? []).filter(p => own.has(p.ref)).map(p => p.ref + ':' + p.num))
    const miss = [...want].filter(p => !got.has(p)), extra = [...got].filter(p => !want.has(p))
    if (miss.length || extra.length) throw new Error(`Baustein ${block.id}, Netz ${name}: ${miss.length ? 'fehlt ' + miss.join(', ') : ''}${miss.length && extra.length ? '; ' : ''}${extra.length ? 'zu viel ' + extra.join(', ') : ''}`)
  }
}
