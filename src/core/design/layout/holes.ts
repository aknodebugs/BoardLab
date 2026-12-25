// Befestigungslöcher: Wunsch aus dem Text lesen, Löcher in die Ecken der Platine setzen. Sie sind für die Anordnung feste
// Hindernisse samt Platz für den Schraubenkopf (Hof der Bauform).
import type { Board, Footprint } from '../../model'
import { bodyBox, footprintBox, placeFootprint } from '../../edit/edit'

export type HoleSize = 'M2' | 'M2.5' | 'M3' | 'M4'
export interface HoleWish { n: number; d: HoleSize; /** Lochbild: Abstand der vier Löcher in mm, mittig auf der Platine (vorhandener Rahmen) */ pitch?: number }
/** Durchgangsloch ohne Kupfer je Schraube; Bohrung nach ISO 273 „mittel" bzw. wie in der KiCad-Bibliothek */
export const HOLE_FP: Record<HoleSize, string> = {
  M2: 'MountingHole:MountingHole_2.2mm_M2', 'M2.5': 'MountingHole:MountingHole_2.7mm_M2.5', M3: 'MountingHole:MountingHole_3.2mm_M3', M4: 'MountingHole:MountingHole_4.3mm_M4'
}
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
  return { n: Math.max(1, Math.min(12, n)), d: (size ? 'M' + size : 'M3') in HOLE_FP ? ('M' + (size ?? '3')) as HoleSize : 'M3' }
}
/** Löcher auf die Platine legen (Lage egal – die Anordnung setzt sie in die Ecken). Der Bezeichner wird nicht gedruckt. */
export function addHoles(board: Board, wish: HoleWish, fp: Footprint): Board {
  let b = board
  const used = new Set(b.footprints.map(f => f.ref))
  for (let i = 0, k = 1; i < wish.n; i++) {
    while (used.has('H' + k)) k++
    const ref = 'H' + k; used.add(ref)
    b = placeFootprint(b, { ...fp, texts: [], props: { ...fp.props, FootprintId: HOLE_FP[wish.d] }, excludeFromBom: true, excludeFromPos: true }, wish.pitch && i < 4 ? { x: (b.bbox.minX + b.bbox.maxX) / 2 + (i % 2 ? 0.5 : -0.5) * wish.pitch, y: (b.bbox.minY + b.bbox.maxY) / 2 + (i >= 2 ? 0.5 : -0.5) * wish.pitch } : cornerOf(b, fp, i, wish.n), 0, ref, wish.d)
    const j = b.footprints.length - 1
    b = { ...b, footprints: b.footprints.map((f, q) => q === j ? { ...f, texts: f.texts.filter(t => !/SilkS/.test(t.layer)) } : f) }
  }
  return b
}
/** Ecke i (oben links, oben rechts, unten links, unten rechts; bei zwei Löchern diagonal), mit Platz für den Schraubenkopf */
function cornerOf(b: Board, fp: Footprint, i: number, n: number) {
  const x = footprintBox(fp), r = Math.max(x[2] - x[0], x[3] - x[1], bodyBox(fp)[2] - bodyBox(fp)[0]) / 2 + 0.5, bb = b.bbox
  const c = n === 2 ? [0, 3][i % 2] : i % 4, ring = Math.floor(i / 4), dx = ring * (bb.maxX - bb.minX - 2 * r) / (Math.ceil(n / 4) || 1)
  return { x: c % 2 ? bb.maxX - r - dx : bb.minX + r + dx, y: c >= 2 ? bb.maxY - r : bb.minY + r }
}
