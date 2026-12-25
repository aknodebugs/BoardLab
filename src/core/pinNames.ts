// Pinnamen aus den Quelldateien: eine Schreibweise für alle Importe (Pad.pin).
import type { Pad } from './model'

/** Überstrich: „~CS" (bis zum Ende) oder „~RST~/PA0" (in EAGLE mit „!") → ~{CS} und ~{RST}/PA0 */
export const overbar = (t: string, mark = '~') => !t.includes(mark) || t === mark || t.includes('{') ? t : t.split(mark).map((x, i) => i % 2 && x ? `~{${x}}` : x).join('')

/** „3", „Pin_3", „P$3": Die Bibliothek hat den Pin nur gezählt, nicht benannt */
const COUNTED = /^(?:(?:pin|pad|p\$)[ _-]*)?\d+$/i
/** Name des Pins, wie ihn der Verfasser nennt; undefined, wenn dort nichts („~") oder nur die Nummer steht. Buchstaben („K", „G") bleiben,
 *  auch wenn das Pad genauso heißt; bei Rasterpositionen („A5") ist der gleiche Name nur die Nummer. */
export function pinLabel(raw: string | undefined, num: string): string | undefined {
  const t = (raw ?? '').trim()
  return !t || t === '~' || COUNTED.test(t) || (t === num && /\d/.test(t)) ? undefined : t
}

/** Pinnamen je Pad-Nummer. Mehrere Pins am selben Pad stehen mit Schrägstrich hintereinander. */
export class PinTable {
  private names = new Map<string, string[]>()
  add(num: string, raw: string | undefined): void {
    const n = pinLabel(raw, num); if (!num || !n) return
    const l = this.names.get(num); if (!l) this.names.set(num, [n]); else if (!l.includes(n)) l.push(n)
  }
  get size() { return this.names.size }
  get(num: string): string | undefined { return this.names.get(num)?.join('/') }
  /** Namen an die Pads eines Bauteils schreiben; Löcher ohne Hülse sind kein Anschluss */
  put(pads: Pad[]): void { if (this.size) for (const p of pads) { const n = p.type === 'np_thru' ? undefined : this.get(p.num); if (n) p.pin = n } }
}
