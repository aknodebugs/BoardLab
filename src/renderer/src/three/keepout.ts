// Sperrbereiche der Platine: Flächen, in denen Leiterbahnen, Vias, Pads, Kupferflächen oder Bauteile verboten sind – gefärbt nach
// dem, was verboten ist, mit einer Legende in Worten.
import { isBanned, type Ban, type Board, type Cutout } from '@core/model'

export interface KeepoutKind { key: string; bans: Ban[]; color: string; text: string; count: number; /** Lagen in Worten */ where: string; areas: Cutout[] }

const ALL: Ban[] = ['track', 'via', 'pad', 'pour', 'part']
const WORD: Record<Ban, string> = { track: 'Leiterbahnen', via: 'Vias', pad: 'Pads', pour: 'Kupferflächen', part: 'Bauteile' }
export const bansOf = (c: Cutout): Ban[] => ALL.filter(b => isBanned(c, b))

const join = (l: string[]) => l.length < 2 ? l.join('') : l.slice(0, -1).join(', ') + ' und ' + l[l.length - 1]
/** Was verboten ist, in Worten */
export function banText(bans: Ban[]): string {
  if (!bans.length) return 'nichts verboten'
  if (bans.length === ALL.length) return 'alles verboten'
  if (bans.length === 4 && !bans.includes('part')) return 'kein Kupfer (Leiterbahnen, Vias, Pads, Kupferflächen)'
  return 'keine ' + join(bans.map(b => WORD[b]))
}
/** Farbe nach der stärksten Einschränkung: Bauteile orange, Leiterbahnen rot, nur Vias/Pads violett, nur Flächen blau */
const colorOf = (b: Ban[]) => b.includes('part') ? (b.includes('track') ? '#ff3d9a' : '#ff9f1c') : b.includes('track') ? '#ff4d4d' : b.includes('via') || b.includes('pad') ? '#b57bff' : '#3da5ff'

const layerWord = (l: string) => l === '*' ? 'alle Lagen' : l === 'F.Cu' ? 'oben' : l === 'B.Cu' ? 'unten' : l.replace(/^In(\d+)\.Cu$/, 'innen $1')
/** Sperrbereiche nach Verbot zusammengefasst, die strengsten zuerst */
export function keepoutKinds(b: Board): KeepoutKind[] {
  const m = new Map<string, KeepoutKind>()
  for (const c of b.pourCutouts ?? []) {
    if (c.poly.length < 3) continue
    const bans = bansOf(c), key = bans.join('+') || 'none'
    if (!bans.length) continue
    const k = m.get(key)
    if (k) { k.count++; k.areas.push(c) } else m.set(key, { key, bans, color: colorOf(bans), text: banText(bans), count: 1, where: '', areas: [c] })
  }
  for (const k of m.values()) k.where = [...new Set(k.areas.map(a => a.layer))].sort((x, y) => rank(b, x) - rank(b, y)).map(layerWord).join(', ')
  return [...m.values()].sort((x, y) => y.bans.length - x.bans.length)
}
const rank = (b: Board, l: string) => l === '*' ? -1 : b.copperLayers.indexOf(l)
/** Auf welcher Seite ein Sperrbereich gezeigt wird: Innenlagen und „alle Lagen" auf beiden */
export const sidesOf = (c: Cutout): { top: boolean; bottom: boolean } => c.layer === 'F.Cu' ? { top: true, bottom: false } : c.layer === 'B.Cu' ? { top: false, bottom: true } : { top: true, bottom: true }
