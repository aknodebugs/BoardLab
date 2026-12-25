// Befestigungslöcher: Wunsch aus dem Text lesen, Löcher in die Ecken der Platine setzen. Sie sind für die Anordnung feste
// Hindernisse samt Platz für den Schraubenkopf (Hof der Bauform).
import type { Board } from '../../model'
import { addMountingHole, SCREWS, type ScrewSize } from '../../edit/mountingHoles'

export type HoleSize = ScrewSize
export interface HoleWish { n: number; d: HoleSize; /** Lochbild: Abstand der vier Löcher in mm, mittig auf der Platine (vorhandener Rahmen) */ pitch?: number }
const WORD: Record<string, number> = { ein: 1, eine: 1, zwei: 2, drei: 3, vier: 4, sechs: 6, acht: 8 }
const HOLE = '(?:befestigungs|montage|schraub(?:en)?|bohr)(?:l(?:ö|oe)ch(?:er|ern)?|loch|bohrung(?:en)?|punkte?n?)|mounting\\s?holes?|m[234](?:[.,]5)?[- ]?(?:l(?:ö|oe)cher|loch|bohrung(?:en)?)|l(?:ö|oe)cher'
/** „4 Befestigungslöcher M3", „mit Montagelöchern", „vier M2,5-Löcher", „ohne Befestigungslöcher" (n = 0); undefined = nichts gesagt */
export function holesInText(text: string): HoleWish | undefined {
  const t = text.toLowerCase(), m = new RegExp(`(?:(\\d{1,2}|${Object.keys(WORD).join('|')})\\s*(?:x|×|stück)?\\s+)?(?:(ohne|keine)\\s+)?(?:m([234](?:[.,]5)?)[- ]?)?(${HOLE})(?:[^.;]{0,14}?\\bm\\s?([234](?:[.,]5)?)(?![\\w]))?`).exec(t)
  if (!m) return undefined
  const size = (m[3] ?? m[5] ?? /m([234](?:[.,]5)?)/.exec(m[4])?.[1])?.replace(',', '.')
  // „Löcher" allein meint auch Lüftung oder Kabel – nur mit Schraubenmaß oder „in den Ecken" gilt es als Befestigung
  if (/^l(?:ö|oe)cher$/.test(m[4]) && !size && !/ecke/.test(t.slice(m.index, m.index + 60))) return undefined
  if (m[2] || /(?:ohne|keine)\s*$/.test(t.slice(0, m.index))) return { n: 0, d: 'M3' }
  const n = m[1] ? Number(m[1]) || WORD[m[1]] : 4
  return { n: Math.max(1, Math.min(12, n)), d: (size ? 'M' + size : 'M3') in SCREWS ? ('M' + (size ?? '3')) as HoleSize : 'M3' }
}
/**
 * Löcher samt Sperrzone für den Schraubenkopf auf die Platine legen. Die Lage ist nur ein Anfang – die Anordnung setzt sie in
 * die Ecken. Ein vorgegebenes Lochbild ist festgesetzt, damit auch ein späteres auto_place es nicht verändert.
 */
export function addHoles(board: Board, wish: HoleWish): Board {
  let b = board
  const bb = b.bbox, r = SCREWS[wish.d].washer / 2 + 0.5, mx = (bb.minX + bb.maxX) / 2, my = (bb.minY + bb.maxY) / 2
  for (let i = 0; i < wish.n; i++) {
    const c = wish.n === 2 ? [0, 3][i] : i % 4, dx = Math.floor(i / 4) * (bb.maxX - bb.minX - 2 * r) / (Math.ceil(wish.n / 4) || 1), p = wish.pitch && i < 4 ? wish.pitch / 2 : 0
    const at = p ? { x: mx + (c % 2 ? p : -p), y: my + (c >= 2 ? p : -p) } : { x: c % 2 ? bb.maxX - r - dx : bb.minX + r + dx, y: c >= 2 ? bb.maxY - r : bb.minY + r }
    const h = addMountingHole(b, at, wish.d)
    b = p ? h.board : { ...h.board, footprints: h.board.footprints.map(f => f.ref === h.ref ? { ...f, locked: undefined } : f) }
  }
  return b
}
