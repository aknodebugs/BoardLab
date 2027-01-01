// Kernspannung eines Bausteins: Diese Netze speisen nur das Innere (1,1 bis 1,8 V). Ein- und Ausgänge arbeiten an einer anderen Versorgung.
// Eine Stelle für alle Prüfungen und die Simulation. Wer die Spannung an den Pins eines Bausteins braucht, lässt coreNets weg und fragt zuerst ioNets.
import type { Board, Footprint } from '../model'
import { padRoles } from '../review/voltages'

/** Nur mit eigener Kernspannung denkbar: RP2040 VREG_VOUT, RP2350 VREG_LX, STM32 VCAP, SAMD VDDCORE, nRF52 DEC1 bis DEC6 und DECUSB, ATmega32U4 UCAP (USB-Regler), FPGA VCCINT, PSoC VCCD, LAN8720A VDDCR */
const CORE_PIN = /^(VREG_?V?OUT|VREG_?LX|VCAP_?\d*|UCAP|VCORE|VDD_?CORE|VDDCR|VCC_?INT|VCCD\d?|DEC\d(_?(DEC)?\d)?|DECUSB)$/i
/** DVDD ist zweideutig: beim RP2040 und bei Audio-Codecs der Kern, bei vielen Wandlern die Versorgung der Digitalpins (AVDD 5 V, DVDD 3,3 V). Ebenso DCVDD und VDDD */
const DIGITAL = /^(DVDD|DCVDD|VDDD)\d?$/i
/** Analogteil oder Endstufe mit eigener Versorgung: Daneben speist DVDD die Digitalpins */
const OTHER_PART = /^(AVDD|VDDA|AVCC|PVDD|PVCC|HVDD|SPKVDD|VM)\d?$/i
/** eigene Versorgung der Ein- und Ausgänge; VDDIO2 des STM32 speist nur einzelne Ports und zählt darum nicht */
const IO_PIN = /^(IOVDD(\d|33)?|QSPI_?IOVDD|VDD_?IO[01]?|(SPI_?)?VCC_?IO_?\d?|VCCO(_?\d+)?|VDRIVE|VIO|DBVDD|OVDD)$/i
const SUPPLY = /^(IOVDD|VDD\w*|VCC\w*|3V3|USB_?VDD|ADC_?AVDD|VREG_?V?IN)$/i
const clean = (n: string | undefined) => (n ?? '').replace(/[~{}]/g, '').toUpperCase()
/** Ein Pin mit mehreren Namen („DEC4/DEC6") ist nur dann ein Kernpin, wenn es alle seine Namen sind */
const isCore = (n: string) => n !== '' && n.split(/[/,]/).every(t => CORE_PIN.test(t.trim())), hasName = (n: string, re: RegExp) => n.split(/[/,]/).some(t => re.test(t.trim()))

export interface NamedPin<N> { name: string; net: N }
/** Kernspannungsnetze aus Pinname und Netz. DVDD zählt nur, wenn es am eigenen Regler hängt oder die Pins an einem anderen Netz gespeist werden: Ein VCAP-Pin allein sagt nichts über DVDD */
export function coreNetsOf<N>(pins: readonly NamedPin<N>[]): Set<N> {
  const l = pins.filter(p => p.net).map(p => ({ name: clean(p.name), net: p.net })), core = new Set(l.filter(p => isCore(p.name)).map(p => p.net)), io = l.filter(q => hasName(q.name, IO_PIN)).map(q => q.net)
  for (const p of l) if (hasName(p.name, DIGITAL) && io.length && !io.includes(p.net)) core.add(p.net)
  // Speist das Netz zugleich einen anderen Versorgungspin, ist es eine Schiene und kein Kernnetz
  for (const p of l) if (core.has(p.net) && (hasName(p.name, SUPPLY) || hasName(p.name, IO_PIN)) && !isCore(p.name) && !DIGITAL.test(p.name)) core.delete(p.net)
  return core
}
/** Netze, an denen die Ein- und Ausgänge hängen, wenn die Pinnamen es sagen: eigene IO-Versorgung, sonst DVDD neben AVDD oder PVDD. Leer = nicht zu erkennen */
export function ioNetsOf<N>(pins: readonly NamedPin<N>[]): Set<N> {
  const l = pins.filter(p => p.net).map(p => ({ name: clean(p.name), net: p.net })), core = coreNetsOf(pins), of = (re: RegExp) => new Set(l.filter(p => hasName(p.name, re) && !core.has(p.net)).map(p => p.net)), io = of(IO_PIN)
  return io.size ? io : l.some(p => hasName(p.name, OTHER_PART)) ? of(DIGITAL) : new Set()
}
/** Bausteine, deren IO-Versorgung heißt wie anderswo die Leistungs- oder Analogversorgung. ES8311: „Digital Input Voltage Range" bis PVDD + 0,3 V, DVDD 1,6 bis 3,6 V
 *  (Datenblatt, am 31.12.2026 gelesen); für die übrigen ES83xx und TVDD der AK44xx nach der Pinbezeichnung, Datenblatt nicht nachgelesen */
const IO_ALIAS: [part: RegExp, pin: RegExp][] = [[/ES83[128]\d/, /^PVDD$/i], [/AK44\d\d/, /^TVDD$/i]]
const named = (board: Board, f: Footprint): NamedPin<number>[] => { const roles = padRoles(board, f), alias = IO_ALIAS.find(([re]) => re.test(`${f.value} ${f.lib}`.toUpperCase()))?.[1]; return f.pads.map(p => { const n = roles.get(p.num) ?? ''; return { name: alias?.test(clean(n)) ? 'IOVDD' : n, net: p.net } }) }
export const coreNets = (board: Board, f: Footprint): Set<number> => coreNetsOf(named(board, f))
export const ioNets = (board: Board, f: Footprint): Set<number> => ioNetsOf(named(board, f))
/** Welche dieser Netze können die Ein- und Ausgänge speisen? Die eigene IO-Versorgung, wenn sie zu erkennen ist, sonst alle außer der Kernspannung */
export const pinSupplies = (board: Board, f: Footprint, nets: readonly number[]): number[] => { const io = ioNets(board, f), inner = coreNets(board, f); return nets.filter(n => io.size ? io.has(n) : !inner.has(n)) }
