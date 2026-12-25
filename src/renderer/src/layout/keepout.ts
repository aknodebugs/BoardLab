// Layout-Editor: Sperrflächen in Worten – was in einem Bereich nicht liegen darf und auf welcher Lage.
import { isBanned, type Ban, type Board, type Cutout, type Vec2 } from '@core/model'
import { pointInPoly } from '@core/geom'
import { layerName } from '../util'

const WORD: [Ban, string][] = [['track', 'Leiterbahnen'], ['via', 'Vias'], ['pad', 'Pads'], ['pour', 'Kupferflächen'], ['part', 'Bauteile']]
/** kurz für das Schild in der Fläche, z. B. „kein Kupfer" oder „keine Vias, Bauteile" */
export function banText(c: Cutout): string {
  const on = WORD.filter(([k]) => isBanned(c, k)).map(([, w]) => w)
  if (!on.length) return 'ohne Verbot'
  const cu = ['track', 'via', 'pad', 'pour'].every(k => isBanned(c, k as Ban))
  return cu ? (on.length === 5 ? 'kein Kupfer, keine Bauteile' : 'kein Kupfer') : 'keine ' + (on.length > 1 ? on.slice(0, -1).join(', ') + ' und ' + on[on.length - 1] : on[0])
}
/** ganzer Satz für die Statuszeile */
export const keepoutText = (c: Cutout) => `Sperrfläche${c.part ? ` von ${c.part}` : ''} auf ${c.layer === '*' ? 'allen Lagen' : layerName(c.layer)}: ${banText(c)}`
export const cutoutSeen = (c: Cutout, visible: Set<string>) => c.layer === '*' ? visible.size > 0 : visible.has(c.layer)
/** kleinste Sperrfläche unter dem Punkt */
export function keepoutAt(b: Board, p: Vec2, visible: Set<string>): Cutout | null {
  let best: Cutout | null = null, size = Infinity
  for (const c of b.pourCutouts ?? []) {
    if (!cutoutSeen(c, visible) || !pointInPoly(p.x, p.y, c.poly)) continue
    const xs = c.poly.map(q => q.x), ys = c.poly.map(q => q.y), a = (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys))
    if (a < size) { size = a; best = c }
  }
  return best
}
