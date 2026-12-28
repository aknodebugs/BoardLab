// Ist das eine Koaxbuchse? Eine gemeinsame Antwort für Verlegebewertung (Koax-Eingang) und Bestellprüfung (Buchse an der Platinenkante).
import type { Footprint } from '../model'
import { isPin } from '../model'

/** Bauarten. Nicht gemeint sind Zahlenwerte (Widerstand 2.92k, Maß 12.92), Bausteine (SMP1302, SMB347, SMBT3904, MCXN947), Schutzarten (IPX7), Schaltnetzteile (SMPS) und der SMBus */
const NAMES = /(?<![A-Z])(?:(?:RP-?|R)?SMA(?!Z?\d)|SMB(?!\d|T|[ _-]?(?:CLK|DAT|SCL|SDA|ALERT))|SMP(?!\d|S(?![A-Z]))|MM?CX(?![A-Z]\d)|BNC|U\.?FL|I-?PEX|IPX(?![4-9])|TNC|(?<![\d.,])2[.,]92(?=\s?mm|[^\dA-Z]|$))(?![A-Z]{2})|coax/i
/** Bauteile, die nie eine Buchse sind: Dioden, Transistoren, Widerstände, Kondensatoren, Spulen */
const OTHER = /^(?:D|Z|ZD|CR|VD|TVS|LED|ESD|Q|T|R|RN|C|L|FB)\d*$/i
/** so heißen auch Diodengehäuse */
const SHARED = /(?<![A-Z])(?:R?SMA|SMB)(?![A-Z]{2})/i, CLEAR = /coax|connector|buchse|jack|edge|RP-?SMA|SMP|MM?CX|BNC|U\.?FL|I-?PEX|IPX(?![4-9])|TNC|2[.,]92/i

/**
 * SMA und SMB heißen auch Diodengehäuse (Diode_SMD:D_SMA, SMAJ5.0A). Eine Diode hat zwei Anschlüsse, eine Buchse neben dem Mittelleiter
 * mindestens zwei für den Schirm. Mit nur zwei Pads (Schirm als ein Pad gezeichnet) zählt sie, wenn Bezeichner oder Name eine Buchse nennen.
 */
export function isCoaxJack(f: Footprint): boolean {
  const name = `${f.lib} ${f.value}`
  if (!NAMES.test(name) || OTHER.test(f.ref) || /diode|(?:^|:)D-/i.test(f.lib) || /(?:^|[^A-Z])(?:D_|Diode|TVS|SMAJ|SMBJ|SMCJ|P[46]SMA|DO-?214)/i.test(name)) return false
  return !SHARED.test(name) || CLEAR.test(name) || f.pads.filter(isPin).length >= 3 || /^(?:J|X|P|CN|CONN?|ANT|AE|RF|SMA|SMB)\d*$/i.test(f.ref)
}
/** Bauart, die es zum Auflöten auf beide Seiten der Platinenkante gibt; der Katalog führt sie als „Plugin" */
export const isEdgeCoax = (f: Footprint) => isCoaxJack(f) && /SMD|edge/i.test(f.lib) && /SMA|SMB|SMP|MM?CX|BNC|TNC|2[.,]92/i.test(`${f.lib} ${f.value}`)
