// Funkbausteine mit ihren Arbeitsfrequenzen und HF-Anschlüssen (allgemeine Kenntnis aus den Produktbeschreibungen, soweit nichts anderes steht).
// Mehrere Bänder: Welches gemeint ist, sagt die Platine (Netzname, Filter, Aufdruck); sonst wird jedes gerechnet und nur gemeldet, was in allen schlecht ist.
import { NOT_READ } from './origin'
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
export const RADIO_FROM = `Arbeitsfrequenz des Funkbausteins: ${NOT_READ}`
/** Band aus Texten der Platine: „868", „RFM95_868", „433MHz" */
export function bandOf(row: RadioRow, texts: string[]): number[] {
  if (row.mhz.length < 2) return row.mhz
  const hit = row.mhz.filter(f => texts.some(t => new RegExp(`(?<![\\d.])${Math.floor(f)}(?:[.,]\\d+)?(?!\\d)\\s*(M|_|-|$|[^\\dA-Za-zΩ])`, 'i').test(t))); return hit.length === 1 ? hit : row.mhz
}
