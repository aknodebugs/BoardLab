// Batterie- und Akkuhalter erkennen. Am Bezeichner BT allein hängt es nicht: Viele Halter heißen im Projekt nur nach ihrer Teilenummer oder sitzen
// als J1 oder B1 da. Dann zählen Gehäuse, Katalogtext, bekannte Nummern und die Netze an beiden Polen.
import { isPin, type Board, type Footprint } from '../model'
import { netLeaf } from '../netNames'
import { classify } from '../packages'
import { catalogNote } from './catalog'

const prefix = (f: Pick<Footprint, 'ref'>) => (f.ref.match(/^[A-Za-z]+/)?.[0] ?? '').toUpperCase()
/** Halter für 18650-Zellen, deren Nummer das nicht sagt (Keystone Electronics, Reihe „18650 Battery Holders": allgemeine Kenntnis, Katalog nicht nachgelesen) */
const HOLDER_18650 = /(?<![\dA-Z.])(1042|1043|1048|1049)P?(?![\dA-Z.])/i
const WORDS = /batter(y|ie)|akku|li-?ion|lipo|(?<!\d)(18650|21700|14500|16340|26650)(?!\d)|coin ?cell|knopfzelle/i
/** Bausteine rund um den Akku sind keine Zelle */
const CHIP = /^(U|IC|Q|D|R|C|L|FB|F|TP|H|SW|K|T|Y|X|LED|NT|JP)$/

/** Text, aus dem Zelle und Spannung zu lesen sind; undefined = kein Akku und kein Halter */
export function cellText(board: Pick<Board, 'nets'>, f: Footprint): string | undefined {
  const p = prefix(f); if (CHIP.test(p)) return undefined
  const note = catalogNote(f), more = note && /batter(y|ie)[- ]?(holder|connector|clip|box|contact)|coin cell/i.test(`${note.category ?? ''} ${note.descr ?? ''}`) ? ` ${note.descr ?? ''}` : ''
  const own = `${f.value} ${f.lib.split(':').pop() ?? ''} ${f.props.Description ?? ''}${more}`, known = HOLDER_18650.test(`${f.value} ${f.lib} ${f.props['Manufacturer Part'] ?? ''} ${note?.mpn ?? ''}`), say = known && !/18650/.test(own) ? `${own} 18650` : own
  if (/^(BT|BAT|BATT)$/.test(p) || more || WORDS.test(`${f.value} ${f.lib}`) || f.pads.every(q => q.size) && classify(f).kind === 'battery') return say
  // Nummer allein reicht nicht, eine Zahl steht auch woanders: Es müssen zwei Pole mit Akkunamen sein
  const n = [...new Set(f.pads.filter(q => isPin(q) && q.net > 0).map(q => q.net))].map(q => netLeaf(board.nets[q] ?? '').toUpperCase()); if (n.length !== 2) return undefined
  const cell = (s: string) => /^V?(BAT|BATT|CELL|AKKU|ZELLE)/.test(s), minus = (s: string) => /(-|_N|NEG|MINUS|_M)$/.test(s)
  return n.every(cell) && n.filter(minus).length === 1 || known && n.some(cell) ? say : undefined
}
