// Kernspannung eines Bausteins: Diese Netze speisen nur das Innere (1,1 bis 1,8 V). Ein- und Ausgänge arbeiten an einer anderen Versorgung.
// Eine Stelle für alle Prüfungen und die Simulation. Wer die Spannung an den Pins eines Bausteins braucht, lässt coreNets weg und fragt zuerst ioNets.
import type { Board, Footprint } from '../model'
import { padRoles } from '../review/voltages'

/** Nur mit eigener Kernspannung denkbar: RP2040 VREG_VOUT, RP2350 VREG_LX, STM32 VCAP, SAMD VDDCORE, nRF52 DEC1 bis DEC6 und DECUSB */
const CORE_PIN = /^(VREG_?V?OUT|VREG_?LX|VCAP_?\d*|VCORE|VDD_?CORE|DEC\d|DECUSB)$/i
/** DVDD ist zweideutig: beim RP2040 und bei Audio-Codecs der Kern, bei vielen Wandlern die Versorgung der Digitalpins (AVDD 5 V, DVDD 3,3 V) */
const DIGITAL = /^DVDD\d?$/i
/** eigene Versorgung der Ein- und Ausgänge; VDDIO2 des STM32 speist nur einzelne Ports und zählt darum nicht */
const IO_PIN = /^(IOVDD\d?|QSPI_?IOVDD|VDD_?IO[01]?|VCC_?IO\d?|VIO|DBVDD|OVDD)$/i
const SUPPLY = /^(IOVDD|VDD\w*|VCC\w*|3V3|USB_?VDD|ADC_?AVDD|VREG_?V?IN)$/i
const clean = (n: string | undefined) => (n ?? '').replace(/[~{}]/g, '').toUpperCase()

export interface NamedPin<N> { name: string; net: N }
/** Kernspannungsnetze aus Pinname und Netz. DVDD zählt nur, wenn der Baustein einen eigenen Regler dafür hat oder seine Pins an einem anderen Netz gespeist werden */
export function coreNetsOf<N>(pins: readonly NamedPin<N>[]): Set<N> {
  const l = pins.filter(p => p.net).map(p => ({ name: clean(p.name), net: p.net })), core = new Set(l.filter(p => CORE_PIN.test(p.name)).map(p => p.net)), own = pins.some(p => CORE_PIN.test(clean(p.name)))
  for (const p of l) if (DIGITAL.test(p.name) && (own || l.some(q => IO_PIN.test(q.name) && q.net !== p.net))) core.add(p.net)
  // Speist das Netz zugleich einen anderen Versorgungspin, ist es eine Schiene und kein Kernnetz
  for (const p of l) if (core.has(p.net) && SUPPLY.test(p.name) && !CORE_PIN.test(p.name)) core.delete(p.net)
  return core
}
/** Netze, an denen die Ein- und Ausgänge hängen, wenn die Pinnamen es sagen: eigene IO-Versorgung, sonst DVDD neben AVDD. Leer = nicht zu erkennen */
export function ioNetsOf<N>(pins: readonly NamedPin<N>[]): Set<N> {
  const l = pins.filter(p => p.net).map(p => ({ name: clean(p.name), net: p.net })), core = coreNetsOf(pins), of = (re: RegExp) => new Set(l.filter(p => re.test(p.name) && !core.has(p.net)).map(p => p.net)), io = of(IO_PIN)
  return io.size ? io : l.some(p => /^AVDD\d?$/.test(p.name)) ? of(DIGITAL) : new Set()
}
const named = (board: Board, f: Footprint): NamedPin<number>[] => { const roles = padRoles(board, f); return f.pads.map(p => ({ name: roles.get(p.num) ?? '', net: p.net })) }
export const coreNets = (board: Board, f: Footprint): Set<number> => coreNetsOf(named(board, f))
export const ioNets = (board: Board, f: Footprint): Set<number> => ioNetsOf(named(board, f))
