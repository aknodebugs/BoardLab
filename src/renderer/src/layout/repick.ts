// Die Auswahl im Layout merkt sich Plätze in den Listen der Platine. Ändert Claude etwas oder geht es mit Strg+Z zurück, stehen die Teile
// womöglich an anderen Plätzen: Dann wandert die Auswahl mit dem Teil, statt auf ein fremdes zu springen.
import type { Board, Footprint, Track, Vec2, Via } from '../../../core/model'
import type { Pick } from '@core/edit/edit'

type Item = Footprint | Track | Via
const at = (p: Vec2) => `${p.x.toFixed(4)},${p.y.toFixed(4)}`
const listOf = (b: Board, k: Pick['k']): Item[] => k === 'fp' ? b.footprints : k === 'track' ? b.tracks : b.vias
/** woran ein Teil wiederzuerkennen ist; '' = gar nicht */
const keyOf = (b: Board, k: Pick['k'], x: Item): string => {
  if (k === 'fp') return (x as Footprint).ref
  if (k === 'via') return `${b.nets[(x as Via).net]}|${at((x as Via).at)}`
  const t = x as Track; return `${b.nets[t.net]}|${t.layer}|${[at(t.a), at(t.b)].sort().join('|')}`
}
/** Selbst verschoben oder umbenannt: Der Platz stimmt noch, das Teil ist dort nur ein geändertes */
const alike = (a: Board, b: Board, k: Pick['k'], x: Item, y: Item) => k === 'fp' ? (x as Footprint).lib === (y as Footprint).lib && at((x as Footprint).at) === at((y as Footprint).at)
  : a.nets[(x as Via).net] === b.nets[(y as Via).net] && (k === 'via' || (x as Track).layer === (y as Track).layer)

export function repick(was: Board, now: Board, sel: Pick[]): Pick[] {
  let same = true
  const next = sel.flatMap((p): Pick[] => {
    const old = listOf(was, p.k), list = listOf(now, p.k), x = old[p.i]; if (!x) { same = false; return [] }
    if (old === list || list[p.i] === x) return [p]
    const key = keyOf(was, p.k, x)
    if (list[p.i] && key && keyOf(now, p.k, list[p.i]) === key) return [p]
    let i = list.indexOf(x); if (i < 0 && key) i = list.findIndex(y => keyOf(now, p.k, y) === key)
    // eine gezogene Bahn bekommt Knicke oder teilt sich am Abzweig: Neue Stücke hängen hinten an, die Plätze davor bleiben
    const grown = p.k === 'track' && list.length > old.length && old.every((o, j) => list[j] === o || alike(was, now, p.k, o, list[j]))
    if (i < 0 && (old.length === list.length || grown) && alike(was, now, p.k, x, list[p.i])
      // Steht an dem Platz ein Teil, das es vorher schon gab, ist nur nachgerückt worden (eins gelöscht, eins dazu): das gewählte ist weg
      && !old.some(y => y === list[p.i] || keyOf(was, p.k, y) === keyOf(now, p.k, list[p.i]))) return [p]
    same = false; return i < 0 ? [] : [{ k: p.k, i }]
  })
  return same ? sel : next
}
