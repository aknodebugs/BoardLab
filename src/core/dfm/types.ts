// Ergebnis der Fertigungs- und Bestückungsprüfung und gemeinsame Vorarbeit für die einzelnen Prüfungen.
import type { Board, Footprint, Pad, Side, Vec2, Via } from '../model'
import { isFiducial, isPin, maskGrowOf } from '../model'
import { add, circlePoints, drillOutline, padOutline, pointInPoly, rotate } from '../geom'
import { classify, type PkgInfo } from '../packages'
import { bodyPrisms } from '../partBody'
import { measuredBody } from '../modelBody'
import { fabOf, rulesOf, type FabProfile } from '../rules'
import { layerDepths } from '../stackup'
import type { DrcKind } from '../drc'
import { gapGroup } from './limits'
import { AreaIndex, boxOf, Grid, type Box } from './shapes'

export type DfmId = 'partGap' | 'partHeight' | 'solderAccess' | 'screw' | 'silkPad' | 'polarity' | 'maskWeb' | 'maskCopper' | 'viaInPad' | 'viaNearPad'
  | 'holes' | 'slots' | 'edgeCopper' | 'panel' | 'tombstone' | 'heatPads' | 'acid' | 'paste' | 'conveyor' | 'fiducials'
export const DFM_LABEL: Record<DfmId, string> = {
  partGap: 'Abstand der Bauteile', partHeight: 'Höhe unter überstehenden Teilen', solderAccess: 'Platz zum Handlöten', screw: 'Schraubenkopf und Scheibe',
  silkPad: 'Bestückungsdruck auf Pads', polarity: 'Pin 1 und Polung', maskWeb: 'Lötstoppsteg', maskCopper: 'Kupfer in der Lötstopp-Öffnung', viaInPad: 'Via im Pad', viaNearPad: 'Via nah am Pad',
  holes: 'Bohrung und Platinendicke', slots: 'Langlöcher und Randbohrungen', edgeCopper: 'Kupfer an Kante und V-Nut', panel: 'Nutzen', tombstone: 'Aufgestellte Bauteile',
  heatPads: 'Wärmeanbindung der Pads', acid: 'Spitze Winkel im Kupfer', paste: 'Lotpaste', conveyor: 'Rand für den Transport', fiducials: 'Passermarken'
}
export const DFM_ORDER = Object.keys(DFM_LABEL) as DfmId[]
/** ok = geprüft und in Ordnung, finding = Befund, open = nicht geprüft (Grund im Text) */
export type DfmState = 'ok' | 'finding' | 'open'
export interface DfmSpot { at: Vec2; refs?: string[]; value?: number; /** Lage oder Seite, auf der die Stelle liegt */ layer?: string }
export interface DfmItem {
  id: DfmId
  /** unveränderliche Kennung des Befunds (Prüfung, Ursache, Seite), z. B. zum Freigeben */
  key: string
  /** warn = klären, bevor bestellt wird; info = Hinweis, viele Platinen werden so gebaut */
  level: 'error' | 'warn' | 'info'
  state: DfmState
  text: string
  at?: Vec2; layer?: string; refs?: string[]
  /** gemessener Wert der ersten Stelle und die Grenze dazu, beide in mm, wenn in limit nichts anderes steht */
  value?: number; min?: number
  /** Grenze in Worten und ihre Fundstelle */
  limit?: string; source?: string
  /** alle Stellen, wenn der Befund mehrere zusammenfasst (die erste steht in at) */
  spots?: DfmSpot[]
  /** Diese Art meldet auch die Regelprüfung – wer beide zeigt, lässt eine weg */
  drc?: DrcKind
  /** nur bei open: Es gibt auf dieser Platine nichts, was zu prüfen wäre (keine Bohrungen, kein Nutzen …); ohne na fehlt eine Angabe */
  na?: boolean
  /** Text für einen Teil der Stellen, wenn andere schon anderswo stehen oder freigegeben sind */
  say?: (s: DfmSpot[]) => string
}

/** Säule eines Bauteils in Platinenlage; z zählt von der Oberseite der Platine nach oben, die Unterseite liegt bei −Dicke */
export interface Solid { poly: Vec2[]; box: Box; z0: number; z1: number; what: 'body' | 'pad' | 'pin' }
export interface Part {
  f: Footprint; i: number; name: string; pk: PkgInfo; group: ReturnType<typeof gapGroup>
  /** Körper; leer, wenn BoardLab keinen kennt */
  body: Solid[]; pads: Solid[]; pins: Solid[]; box: Box
  /** Grundriss nur geschätzt (weder Datei, Modell, Bauformname noch Norm); guessH: Höhe geschätzt */
  guess: boolean; guessH: boolean
  /** Körper aus einem automatisch gesuchten 3D-Modell: kann eine andere Bauform zeigen (Stecker liegend statt stehend) */
  found: boolean
  smd: boolean
}
export interface Open { pad: Pad; fp: number; poly: Vec2[]; copper: Vec2[]; box: Box }
export interface Ctx {
  board: Board; fab: FabProfile; T: number
  outline?: Vec2[]; holes: Vec2[][]
  parts: Part[]
  inside: boolean[]
  /** Lötstopp-Öffnungen der Pads je Seite */
  opens: Record<Side, Open[]>; openGrid: Record<Side, Grid<Open>>
  area: (layer: string) => AreaIndex
  tracks: (layer: string) => Grid<number>
  outer: Record<Side, string>
  /** einmal gerechnete Anbindung eines Pads je Lage, siehe contact() */
  touch: Map<Pad, Map<string, Contact>>
  /** Tiefe der Kupferlagen, beim ersten Sackloch gerechnet, siehe viaDepth() */
  depths?: number[]
}
export interface Contact { /** Anteil des Umfangs, an dem Kupfer desselben Netzes weitergeht */ frac: number; zone: number; tracks: number; runs: number; per: number; /** eigene Fläche ringsum */ solid: boolean }

export const mm = (v: number, d = 2) => v.toFixed(d).replace(/\.?0+$/, '').replace('.', ',') || '0'
export const many = (n: number, one: string, more: string) => n === 1 ? one : `${n} ${more}`
export const nameOf = (f: Footprint) => f.ref || f.value || f.lib.split(':').pop() || 'Bauteil ohne Namen'
export const listRefs = (r: string[], n = 6) => { const u = [...new Set(r)]; return u.slice(0, n).join(', ') + (u.length > n ? ` und ${u.length - n} weitere` : '') }
/** Kleine Bohrung mitten im SMD-Pad desselben Bauteils ist ein Via, kein Loch für ein Bein */
export const isLeg = (p: Pad) => p.type === 'thru' && !!p.drill && Math.max(p.drill.d, p.drill.w ?? 0) >= 0.55

/** Tiefe einer Via-Bohrung in mm: die Platinendicke, bei Sacklöchern und verdeckten Vias nur die Strecke zwischen ihren Lagen */
export function viaDepth(c: Ctx, v: Via): number {
  if (!v.span) return c.T
  c.depths ??= layerDepths(c.board)
  const L = c.board.copperLayers, i = L.indexOf(v.span[0]), k = L.indexOf(v.span[1])
  return i >= 0 && k >= 0 && Math.abs(c.depths[k] - c.depths[i]) || c.T
}

export function buildCtx(board: Board): Ctx {
  const T = board.thickness, outline = board.outline[0]?.length >= 3 ? board.outline[0] : undefined
  const exp = board.maskExpansion ?? 0.05, L = board.copperLayers
  const areas = new Map<string, AreaIndex>(), grids = new Map<string, Grid<number>>()
  const ob = outline && boxOf(outline)
  const inside = board.footprints.map(f => !outline || (f.pads.length ? f.pads.map(p => p.at) : [f.at]).some(q => q.x >= ob![0] - 1 && q.x <= ob![2] + 1 && q.y >= ob![1] - 1 && q.y <= ob![3] + 1 && (pointInPoly(q.x, q.y, outline) || f.pads.length < 40)))
  const ctx: Ctx = {
    board, T, fab: fabOf(rulesOf(board), board), outline, holes: board.outline.slice(1), parts: [], inside,
    opens: { top: [], bottom: [] }, openGrid: { top: new Grid(), bottom: new Grid() }, outer: { top: L[0], bottom: L[L.length - 1] }, touch: new Map(),
    area: l => { let a = areas.get(l); if (!a) areas.set(l, a = new AreaIndex(board.zones.filter(z => z.layer === l && z.filled))); return a },
    tracks: l => { let g = grids.get(l); if (!g) { grids.set(l, g = new Grid()); board.tracks.forEach((t, i) => { if (t.layer === l) g!.add(boxOf(t.m ? [t.a, t.b, t.m] : [t.a, t.b], t.w / 2 + (t.m ? 0.3 : 0)), i) }) } return g }
  }
  board.footprints.forEach((f, i) => {
    if (!inside[i]) return
    for (const side of ['top', 'bottom'] as const) for (const p of f.pads) {
      if (!p.layers.includes(side === 'top' ? 'F.Mask' : 'B.Mask')) continue
      const poly = padOutline(p, maskGrowOf(p, exp)); if (poly.length < 3) continue
      const o: Open = { pad: p, fp: i, poly, copper: padOutline(p), box: boxOf(poly) }
      ctx.opens[side].push(o); ctx.openGrid[side].add(o.box, o)
    }
    if (f.noBody || isFiducial(f) || f.dnp) return
    const pk = classify(f), sgn = f.side === 'top' ? 1 : -1, base = f.side === 'top' ? 0 : -T
    const solid = (poly: Vec2[], z0: number, z1: number, what: Solid['what']): Solid => { const a = base + sgn * z0, b = base + sgn * z1; return { poly, box: boxOf(poly), z0: Math.min(a, b), z1: Math.max(a, b), what } }
    const body = bodyPrisms(f, pk).map(b => solid((b.c ? circlePoints(b.c, b.r!, 24) : b.poly!).map(q => add(f.at, rotate(q, f.rot))), b.z0, b.z1, 'body'))
    const cu = f.pads.filter(isPin)
    const pads = cu.filter(p => p.type !== 'thru').map(p => solid(padOutline(p), 0, 0.05, 'pad'))
    // Beine ragen bis rund 1,5 mm aus der Gegenseite
    const pins = f.pads.filter(isLeg).map(p => solid(drillOutline(p), -T - 1.5, 0.05, 'pin'))
    const all = [...body, ...pads, ...pins]; if (!all.length) return
    const box: Box = [Math.min(...all.map(s => s.box[0])), Math.min(...all.map(s => s.box[1])), Math.max(...all.map(s => s.box[2])), Math.max(...all.map(s => s.box[3]))]
    const loose = (x?: string) => x === undefined || x === 'est'
    ctx.parts.push({ f, i, name: nameOf(f), pk, group: gapGroup(pk, cu.length), body, pads, pins, box, guess: !f.solids?.length && loose(pk.from) && pk.kind !== 'none' || pk.kind === 'generic' && !f.solids?.length && !f.body, guessH: !f.solids?.length && loose(pk.hFrom), found: !!f.found && !!measuredBody(f) && !f.solids?.length, smd: cu.length > 0 && !pins.length })
  })
  return ctx
}
