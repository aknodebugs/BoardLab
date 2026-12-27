// Zeichnungen und Texte auf Kupferlagen (Logos, Antennen, Shunts, Lötbrücken): Kupfer, das kein Pad und keine Bahn ist, aber
// Abstand verlangt. Für das Verlegen als feste Hindernisse, mit dem Netz, an dem sie hängen.
import type { Board } from '../model'
import { analyzeCopper, type Owner } from './copper'

export interface FreeCopper { layers: number[]; segs: NonNullable<Owner['segs']>; poly?: Owner['poly']; /** Netze, die es berühren dürfen */ nets: Set<number> }
const memo = new WeakMap<Board['footprints'], { g: Board['graphics']; t: Board['texts']; /** Lagen: Das Ergebnis nennt sie nach ihrer Nummer */ l: string; out: FreeCopper[] }>()

export function freeCopper(b: Board): FreeCopper[] {
  const hit = memo.get(b.footprints); if (hit && hit.g === b.graphics && hit.t === b.texts && hit.l === b.copperLayers.join()) return hit.out
  const cu = (l: string) => b.copperLayers.includes(l)
  let out: FreeCopper[] = []
  if (b.graphics.some(g => cu(g.layer)) || b.texts.some(t => cu(t.layer)) || b.footprints.some(f => f.graphics.some(g => cu(g.layer)) || f.texts.some(t => cu(t.layer))))
    out = analyzeCopper({ ...b, tracks: [], vias: [], zones: [] }, 0, true).owners.filter(o => o.kind === 'graphic').map(o => ({ layers: o.layers, segs: o.segs ?? [], poly: o.poly, nets: new Set([...(o.net > 0 ? [o.net] : []), ...(o.allow ?? [])]) }))
  memo.set(b.footprints, { g: b.graphics, t: b.texts, l: b.copperLayers.join(), out })
  return out
}
