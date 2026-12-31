// Funkbausteine mit ihren Arbeitsfrequenzen und HF-Anschlüssen (aus Erfahrung, soweit READ keinen Beleg nennt).
// Mehrere Bänder: Welches gemeint ist, sagt die Platine (Netzname, Filter, Aufdruck); sonst wird jedes gerechnet und nur gemeldet, was in allen schlecht ist.
import { gelesen, UNREAD } from './origin'
export interface RadioRow { re: RegExp; mhz: number[]; tx?: RegExp; rx?: RegExp; /** Empfangseingang ist auf 50 Ω angepasst (Module, GNSS) */ rx50?: boolean }
const SUB = [433.92, 868.3, 915]
export const RADIOS: RadioRow[] = [
  { re: /SX126[1289]|LLCC68/, mhz: SUB, tx: /^RFO$/, rx: /^RFI_?[NP]$/ }, { re: /SX127[69]/, mhz: SUB, tx: /^(RFO(_?[LH]F)?|PA_?BOOST)$/, rx: /^RFI(_?[LH]F)?$/ }, { re: /SX1278/, mhz: [433.92], tx: /^(RFO(_?[LH]F)?|PA_?BOOST)$/, rx: /^RFI(_?[LH]F)?$/ },
  { re: /SX127[237]/, mhz: [868.3, 915], tx: /^(RFO(_?[LH]F)?|PA_?BOOST)$/, rx: /^RFI(_?[LH]F)?$/ }, { re: /STM32WL/, mhz: SUB, tx: /^RFO_?[LH]P$/, rx: /^RFI_?[NP]$/ }, { re: /SX128\d/, mhz: [2440], tx: /^RFIO$/ },
  { re: /CC1101|CC11[0-9]\d|SI44[36]\d|S2-LP|AX5043|RFM69/, mhz: SUB, tx: /^(RF_?[PN]|TX|ANT\w*)$/ }, { re: /CC26\d\d|CC2[45]\d\d/, mhz: [2440], tx: /^RF_?[PN]$/ }, { re: /NRF52|NRF24|NRF53/, mhz: [2440], tx: /^ANT[12]?$/, rx50: true },
  { re: /RFM9\d|RA-0\d|E22-|E32-/, mhz: SUB, tx: /^ANT(ENNA)?$/, rx50: true },
  { re: /STM32WBA?\d/, mhz: [2440], tx: /^RF(IO|1)?$/ }, { re: /NRF54L/, mhz: [2440], tx: /^ANT[12]?$/, rx50: true }, { re: /ESP32|ESP82(66|85)|ESP86(84|85)/, mhz: [2440], tx: /^(LNA(_?IN)?|ANT\d?)$/ },
  { re: /GNSS|(?<![A-Z])GPS|(?<![A-Z])(MAX|NEO|ZED|ZOE)-?(M[678](?!\d)|M10|F\d[PTRH])|ATGM3|(?<![A-Z])L[78][06]\d?(?!\d)|UBX-?M/, mhz: [1575.42], rx: /^RF_?IN$/, rx50: true }
]
/** Wo Frequenzbereich und Name des Funkanschlusses nachgelesen sind. Alles andere in RADIOS stammt aus Erfahrung */
const les = (doc: string, place: string) => gelesen(doc, place, '2026-12-31'), READ: [RegExp, string][] = [
  [/SX126[12]/, les('Semtech SX1261/2 (DS.SX1261-2.W.APP Rev. 1.2)', 'S. 1: 150 bis 960 MHz; S. 12: RFI_P, RFI_N, RFO')], [/CC1101/, les('TI CC1101 (SWRS061I)', 'S. 1: 300-348, 387-464, 779-928 MHz; S. 21: RF_P, RF_N')], [/(?<![A-Z])MAX-?M10S/, les('u-blox MAX-M10S', 'S. 6: 1575,42 MHz; S. 9 und 12: RF_IN, 50 Ω')],
  [/STM32WB55/, les('ST DS11929 Rev 18', 'S. 24: RF1; S. 87: 2402 bis 2480 MHz')], [/STM32WBA5[24]/, les('ST DS14127 Rev 10', 'S. 74, Pinliste: RF')], [/NRF54L(15|10|05)/, les('Nordic nRF54L15 (docs.nordicsemi.com)', 'Pin assignments: ANT, 2,4 GHz')], [/NRF52840/, les('Nordic nRF52840 (docs.nordicsemi.com)', 'Pin assignments: ANT')],
  [/ESP32-?S3/, les('Espressif ESP32-S3 Datasheet v2.2', 'S. 16: LNA_IN; S. 70: 2412 bis 2484 MHz')], [/ESP32-?C3/, les('Espressif ESP32-C3 Datasheet v2.5', 'S. 16: LNA_IN; S. 60: 2412 bis 2484 MHz')], [/ESP32(?!-?[SCHP]\d)/, les('Espressif ESP32 Datasheet v5.3', 'S. 17: LNA_IN; S. 53: 2412 bis 2484 MHz')],
  [/ESP8684|ESP32-?C2/, les('Espressif ESP8684 Datasheet v2.3', 'S. 15: ANT; S. 48: 2412 bis 2484 MHz')], [/ESP8266/, les('Espressif ESP8266EX Datasheet v7.1', 'S. 7: 2,4 bis 2,5 GHz; S. 9: LNA')]
]
/** Beleg für Arbeitsfrequenz und Pinnamen eines Funkbausteins */
export const radioFrom = (text: string): string => READ.find(([re]) => re.test(text))?.[1] ?? `Arbeitsfrequenz und Pinnamen des Funkbausteins: ${UNREAD}`
/** Band aus Texten der Platine: „868", „RFM95_868", „433MHz" */
export function bandOf(row: RadioRow, texts: string[]): number[] {
  if (row.mhz.length < 2) return row.mhz
  const hit = row.mhz.filter(f => texts.some(t => new RegExp(`(?<![\\d.])${Math.floor(f)}(?:[.,]\\d+)?(?!\\d)\\s*(M|_|-|$|[^\\dA-Za-zΩ])`, 'i').test(t))); return hit.length === 1 ? hit : row.mhz
}
