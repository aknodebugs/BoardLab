// Getrennte Eingänge: Der Optokoppler trennt nur, wenn auch das Kupfer der beiden Seiten Abstand hält. Alle Netze der Eingangsseite kommen
// in eine Netzklasse mit großem Abstand zu allem anderen; Verleger, Flächen und Regelprüfung halten sich daran.
import type { Board, Footprint } from '../model'
import { GND_RE } from '../netNames'

/**
 * Abstand (mm) zwischen Eingangsseite und Rest der Platine. IEC 60664-1, Kriechstrecken: 2,0 mm reichen für 200 V Arbeitsspannung bei
 * Verschmutzungsgrad 2 und Isolierstoffgruppe III (FR-4). Hier ist es eine Funktionstrennung für 12-/24-V-Signale, keine Schutztrennung.
 */
export const ISO_GAP = 2
const OPTO = /^Isolator:|LTV-?8\d7|PC8\d7|EL8\d7|TLP\d{3}|6N13\d/i
/** Eingangsseite im 4-poligen Gehäuse: Pins 1 und 2 (Leuchtdiode) */
const LED_PINS = ['1', '2']

/** Netze der getrennten Eingangsseite (Nummern): von den LED-Pins der Optokoppler über Widerstände, Dioden und Kondensatoren bis zur Klemme. */
export function isolatedNets(board: Board): number[] {
  const real = (f: Footprint) => f.pads.filter(p => p.net > 0)
  const couplers = board.footprints.filter(f => (OPTO.test(f.value ?? '') || OPTO.test(f.props.Symbol ?? '')) && new Set(f.pads.map(p => p.num).filter(Boolean)).size === 4)
  const far = new Set(couplers.flatMap(f => real(f).filter(p => !LED_PINS.includes(p.num)).map(p => p.net)))
  const side = new Set(couplers.flatMap(f => real(f).filter(p => LED_PINS.includes(p.num)).map(p => p.net)))
  const twoPole = board.footprints.filter(f => /^(R|D|C|L|FB)\d/.test(f.ref) && new Set(real(f).map(p => p.net)).size === 2)
  for (let grown = true; grown;) {
    grown = false
    for (const f of twoPole) { const n = [...new Set(real(f).map(p => p.net))]; if (n.some(x => side.has(x))) for (const x of n) if (!side.has(x)) { side.add(x); grown = true } }
  }
  // Berührt die Eingangsseite Masse oder die Ausgangsseite, ist nichts getrennt – dann auch keine Klasse, die das vorgibt
  return [...side].some(n => far.has(n) || GND_RE.test(board.nets[n] ?? '')) ? [] : [...side].sort((a, b) => a - b)
}
