// Ist das eine Koaxbuchse? Eine gemeinsame Antwort für Verlegebewertung (Koax-Eingang) und Bestellprüfung (Buchse an der Platinenkante).
import type { Footprint } from '../model'
import { isPin } from '../model'

const NAMES = /(?<![A-Z])(?:(?:RP-?|R)?SMA|SMB|SMP|MM?CX|BNC|U\.?FL|I-?PEX|IPX|TNC|2[.,]92)(?![A-Z]{2})|coax/i
/** so heißen auch Diodengehäuse */
const SHARED = /(?<![A-Z])(?:R?SMA|SMB)(?![A-Z]{2})/i, CLEAR = /coax|connector|buchse|jack|RP-?SMA|SMP|MM?CX|BNC|U\.?FL|I-?PEX|IPX|TNC|2[.,]92/i

/**
 * SMA und SMB heißen auch Diodengehäuse (Diode_SMD:D_SMA, SMAJ5.0A). Eine Diode hat zwei Anschlüsse, eine Buchse neben dem Mittelleiter
 * mindestens zwei für den Schirm. Mit nur zwei Pads (Schirm als ein Pad gezeichnet) zählt sie, wenn Bezeichner oder Name eine Buchse nennen.
 */
export function isCoaxJack(f: Footprint): boolean {
  const name = `${f.lib} ${f.value}`
  if (!NAMES.test(name) || /^(?:D|Z|ZD|CR|VD|TVS|LED|ESD)\d*$/i.test(f.ref) || /diode/i.test(f.lib) || /(?:^|[^A-Z])(?:D[_-]|Diode|TVS|SMAJ|SMBJ|SMCJ|P[46]SMA|DO-?214)/i.test(name)) return false
  return !SHARED.test(name) || CLEAR.test(name) || f.pads.filter(isPin).length >= 3 || /^(?:J|X|P|CN|CONN?|ANT|AE|RF|SMA|SMB)\d*$/i.test(f.ref)
}
/** Bauart, die es zum Auflöten auf beide Seiten der Platinenkante gibt; der Katalog führt sie als „Plugin" */
export const isEdgeCoax = (f: Footprint) => isCoaxJack(f) && /SMD|edge/i.test(f.lib) && /SMA|SMB|SMP|MM?CX|BNC|TNC|2[.,]92/i.test(`${f.lib} ${f.value}`)
