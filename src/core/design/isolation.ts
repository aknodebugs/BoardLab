// Getrennte Netze: Optokoppler und Relais trennen nur, wenn auch das Kupfer der beiden Seiten Abstand hält. Jede getrennte Seite kommt in
// eine eigene Netzklasse mit großem Abstand zu allem anderen, über alle Lagen; Verleger, Flächen und Regelprüfung halten sich daran.
import type { Board, Footprint } from '../model'
import { GND_RE } from '../netNames'
import { RELAY_GAP, RELAYS } from './relay'

/**
 * Abstand (mm) zwischen Eingangsseite und Rest der Platine. IEC 60664-1, Kriechstrecken: 2,0 mm reichen für 200 V Arbeitsspannung bei
 * Verschmutzungsgrad 2 und Isolierstoffgruppe III (FR-4). Hier ist es eine Funktionstrennung für 12-/24-V-Signale, keine Schutztrennung.
 */
export const ISO_GAP = 2
const OPTO = /^Isolator:|LTV-?8\d7|PC8\d7|EL8\d7|TLP\d{3}|6N13\d/i
/** Eingangsseite im 4-poligen Gehäuse: Pins 1 und 2 (Leuchtdiode) */
const LED_PINS = ['1', '2']
/** getrennte Seite: Netze (Nummern), verlangter Abstand; ref/partGap: das Relais, dessen Stifte enger liegen als der Abstand */
export interface IsolatedSide { kind: 'input' | 'relay'; name: string; nets: number[]; gap: number; ref?: string; partGap?: number }

const real = (f: Footprint) => f.pads.filter(p => p.net > 0)
/** Netze, die von `side` aus über zweipolige Bauteile zusammenhängen */
function spread(board: Board, side: Set<number>): Set<number> {
  const twoPole = board.footprints.filter(f => /^(R|D|C|L|FB)\d/.test(f.ref) && new Set(real(f).map(p => p.net)).size === 2)
  for (let grown = true; grown;) {
    grown = false
    for (const f of twoPole) { const n = [...new Set(real(f).map(p => p.net))]; if (n.some(x => side.has(x))) for (const x of n) if (!side.has(x)) { side.add(x); grown = true } }
  }
  return side
}

/** Eingangsseite der Optokoppler: von den LED-Pins über Widerstände, Dioden und Kondensatoren bis zur Klemme. */
function inputSide(board: Board): number[] {
  const couplers = board.footprints.filter(f => (OPTO.test(f.value ?? '') || OPTO.test(f.props.Symbol ?? '')) && new Set(f.pads.map(p => p.num).filter(Boolean)).size === 4)
  const far = new Set(couplers.flatMap(f => real(f).filter(p => !LED_PINS.includes(p.num)).map(p => p.net)))
  const side = spread(board, new Set(couplers.flatMap(f => real(f).filter(p => LED_PINS.includes(p.num)).map(p => p.net))))
  // Berührt die Eingangsseite Masse oder die Ausgangsseite, ist nichts getrennt – dann auch keine Klasse, die das vorgibt
  return [...side].some(n => far.has(n) || GND_RE.test(board.nets[n] ?? '')) ? [] : [...side].sort((a, b) => a - b)
}

/** Alle getrennten Seiten: die Optokoppler-Eingänge zusammen, die Kontakte jedes Relais für sich. */
export function isolatedSides(board: Board): IsolatedSide[] {
  const out: IsolatedSide[] = [], inp = inputSide(board)
  if (inp.length) out.push({ kind: 'input', name: 'Getrennte Eingänge', nets: inp, gap: ISO_GAP })
  for (const f of board.footprints) {
    const t = RELAYS.find(t => t.coils.some(c => c.value === f.value)); if (!t) continue
    const at = (nums: readonly string[]) => real(f).filter(p => nums.includes(p.num)).map(p => p.net)
    const coil = new Set(at(t.coil)), side = spread(board, new Set(at([...t.com, t.no, t.nc])))
    if (!side.size || [...side].some(n => coil.has(n) || GND_RE.test(board.nets[n] ?? '')) || out.some(o => o.nets.some(n => side.has(n)))) continue
    out.push({ kind: 'relay', name: `Relaiskontakte ${f.ref}`, nets: [...side].sort((a, b) => a - b), gap: RELAY_GAP, ref: f.ref, ...(t.gap < RELAY_GAP ? { partGap: t.gap } : {}) })
  }
  return out
}
/** Netze aller getrennten Seiten (Nummern). */
export const isolatedNets = (board: Board): number[] => [...new Set(isolatedSides(board).flatMap(s => s.nets))].sort((a, b) => a - b)
