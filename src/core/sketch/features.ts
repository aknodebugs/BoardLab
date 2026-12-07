// Skizze → Platine, dauerhaft verknüpft (wie Features im CAD): ein Kreis wird Bohrung (ohne Kupfer oder
// durchkontaktiert mit Restring und Netz), eine geschlossene Kontur Kupferfläche oder Sperrbereich. Die erzeugten
// Teile tragen eine Marke (Lage#Feature) und werden nach jeder Skizzenänderung neu erzeugt – Maße und Parameter
// bewegen so Bohrungen und Flächen direkt mit.
import type { Board, Footprint, Pad, Pour, Vec2 } from '../model'
import { newPour } from '../edit/edit'
import { profiles } from './build'
import { ent, pt, type Sketch } from './sketch'

export type SkFeature =
  | { id: number; kind: 'hole'; ent: number; plated?: boolean; ring?: number; net?: string }
  | { id: number; kind: 'pour'; ents: number[]; layer: string; net: string }
  | { id: number; kind: 'keepout'; ents: number[]; layer: string }

export const featTag = (layer: string, id: number) => `${layer}#${id}`
export const featEnts = (f: SkFeature) => f.kind === 'hole' ? [f.ent] : f.ents
/** Elemente, die an der Platine hängen (zählen nicht zu Umriss oder Druck) */
export function featureEntSet(s: Sketch): Set<number> { return new Set((s.features ?? []).flatMap(featEnts)) }

const area = (p: Vec2[]) => Math.abs(p.reduce((s, q, i) => { const r = p[(i + 1) % p.length]; return s + q.x * r.y - r.x * q.y }, 0) / 2)
/** Geschlossene Kontur aus genau diesen Elementen (auch projizierte oder Konstruktionslinien) */
export function loopOf(s: Sketch, ids: number[]): Vec2[] | null {
  const set = new Set(ids)
  const sub: Sketch = { ...s, entities: s.entities.filter(e => set.has(e.id)).map(e => ({ ...e, proj: undefined, cons: undefined })), features: [] }
  const pr = profiles(sub)
  if (!pr.loops.length || pr.open.length) return null
  return pr.loops.sort((a, b) => area(b) - area(a))[0]
}

export type NewFeature = { kind: 'hole'; ent: number; plated?: boolean; ring?: number; net?: string } | { kind: 'pour'; ents: number[]; layer: string; net: string } | { kind: 'keepout'; ents: number[]; layer: string }

/** Verknüpfung anlegen; Elemente, die schon an einer anderen hängen, werden umgehängt. */
export function addFeature(s: Sketch, f: NewFeature): { sketch: Sketch; ok: boolean; why?: string } {
  if (f.kind === 'hole') {
    const e = ent(s, f.ent)
    if (!e || e.t !== 'circle') return { sketch: s, ok: false, why: 'Eine Bohrung entsteht aus einem Kreis.' }
    if (e.proj) return { sketch: s, ok: false, why: 'Projizierte Kreise sind schon Bohrungen der Platine.' }
  } else if (!loopOf(s, f.ents)) return { sketch: s, ok: false, why: 'Die gewählten Elemente bilden keine geschlossene Kontur.' }
  const ids = new Set(f.kind === 'hole' ? [f.ent] : f.ents)
  const old = (s.features ?? []).filter(x => featEnts(x).some(id => ids.has(id)))
  const keep = (s.features ?? []).filter(x => !old.includes(x))
  // dieselben Elemente neu einstellen: Nummer bleibt, damit Bohrung/Fläche auf der Platine dieselbe bleibt
  const id = old.length === 1 && old[0].kind === f.kind ? old[0].id : Math.max(0, ...(s.features ?? []).map(x => x.id)) + 1
  return { sketch: { ...s, features: [...keep, { ...f, id } as SkFeature] }, ok: true }
}
export function removeFeature(s: Sketch, id: number): Sketch { return { ...s, features: (s.features ?? []).filter(f => f.id !== id) } }

function holeFootprint(b: Board, ref: string, tag: string, c: Vec2, d: number, plated: boolean, ring: number, net: number): Footprint {
  const D = plated ? d + 2 * ring : d
  const pad: Pad = {
    num: plated ? '1' : '', type: plated ? 'thru' : 'np_thru', shape: 'circle', at: { x: c.x, y: c.y }, local: { x: 0, y: 0 }, rot: 0,
    size: { x: D, y: D }, rratio: 0, drill: { d }, layers: [...b.copperLayers, 'F.Mask', 'B.Mask'], net: plated ? net : 0
  }
  const f = (n: number) => String(Math.round(n * 100) / 100).replace('.', ',')
  return {
    ref, value: `Bohrung Ø${f(d)}${plated ? ' DK' : ''}`, lib: 'BoardLab:Bohrung', at: { x: c.x, y: c.y }, rot: 0, side: 'top',
    pads: [pad], graphics: [], localGraphics: [], texts: [], models: [], props: { sketchFeat: tag },
    dnp: false, excludeFromBom: true, excludeFromPos: true, tht: false
  }
}

export interface SyncInfo { holes: number; pours: number; keepouts: number; broken: string[] }

/**
 * Erzeugte Teile aller Skizzen neu aufbauen. Bohrungen behalten ihre Bezeichnung (H1 …), Flächen ihre
 * Einstellungen (Abstände, Anschlussart, Vorrang). Ungültige Verknüpfungen (z. B. Kontur offen) stehen in broken.
 */
export function syncFeatures(board: Board): { board: Board; info: SyncInfo } {
  const info: SyncInfo = { holes: 0, pours: 0, keepouts: 0, broken: [] }
  const had = board.footprints.some(f => f.props.sketchFeat) || (board.pours ?? []).some(p => p.sketch) || (board.pourCutouts ?? []).some(c => c.sketch)
  const any = Object.values(board.sketches ?? {}).some(s => s.features?.length)
  if (!had && !any) return { board, info }
  const prevFp = new Map(board.footprints.filter(f => f.props.sketchFeat).map(f => [f.props.sketchFeat, f]))
  const prevPour = new Map((board.pours ?? []).filter(p => p.sketch).map(p => [p.sketch!, p]))
  const footprints = board.footprints.filter(f => !f.props.sketchFeat)
  const pours: Pour[] = (board.pours ?? []).filter(p => !p.sketch)
  const cutouts = (board.pourCutouts ?? []).filter(c => !c.sketch)
  const used = new Set(footprints.map(f => f.ref))
  const nextRef = () => { let n = 1; while (used.has('H' + n)) n++; used.add('H' + n); return 'H' + n }
  const netIdx = (name?: string) => { const i = name ? board.nets.indexOf(name) : -1; return i > 0 ? i : 0 }
  for (const [layer, s] of Object.entries(board.sketches ?? {})) {
    for (const f of s.features ?? []) {
      const tag = featTag(layer, f.id)
      if (f.kind === 'hole') {
        const e = ent(s, f.ent)
        if (!e || e.t !== 'circle') { info.broken.push(`Bohrung ${tag}: Kreis fehlt`); continue }
        const prev = prevFp.get(tag)
        const ref = prev && !used.has(prev.ref) ? (used.add(prev.ref), prev.ref) : nextRef()
        footprints.push(holeFootprint(board, ref, tag, pt(s, e.c), 2 * e.r, !!f.plated, f.ring ?? 0.6, netIdx(f.net)))
        info.holes++
      } else {
        const loop = loopOf(s, f.ents)
        if (!loop) { info.broken.push(`${f.kind === 'pour' ? 'Fläche' : 'Sperrbereich'}: Kontur nicht geschlossen`); continue }
        if (f.kind === 'pour') {
          const prev = prevPour.get(tag), net = netIdx(f.net)
          pours.push(prev ? { ...prev, layer: f.layer, net, outline: loop } : { ...newPour(board, f.layer, net, loop), sketch: tag })
          info.pours++
        } else { cutouts.push({ layer: f.layer, poly: loop, keepout: true, sketch: tag }); info.keepouts++ }
      }
    }
  }
  return { board: { ...board, footprints, pours, pourCutouts: cutouts, edited: true }, info }
}
