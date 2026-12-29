// Kernspannung eines Controllers: Diese Netze speisen nur das Innere (1,1 bis 1,8 V). Ein- und Ausgänge arbeiten an der anderen Versorgung.
import type { Board, Footprint } from '../model'
import { padRoles } from '../review/voltages'

/** RP2040/RP2350 DVDD und VREG_VOUT, STM32 VCAP, SAMD VDDCORE, nRF52 DEC1 bis DEC6 */
const CORE_PIN = /^(DVDD|VREG_?V?OUT|VREG_?LX|VCAP_?\d*|VCORE|VDD_?CORE|DEC\d|DECUSB)$/i
/** Netze an den Kernspannungs-Pins eines Bausteins; ein Netz, das zugleich einen anderen Versorgungspin speist, gehört nicht dazu */
export function coreNets(board: Board, f: Footprint): Set<number> {
  const roles = padRoles(board, f), name = (p: { num: string }) => (roles.get(p.num) ?? '').replace(/[~{}]/g, ''), core = new Set(f.pads.filter(p => p.net > 0 && CORE_PIN.test(name(p))).map(p => p.net))
  for (const p of f.pads) if (core.has(p.net) && /^(IOVDD|VDD\w*|VCC\w*|3V3|USB_?VDD|ADC_?AVDD|VREG_?V?IN)$/i.test(name(p)) && !CORE_PIN.test(name(p))) core.delete(p.net)
  return core
}
