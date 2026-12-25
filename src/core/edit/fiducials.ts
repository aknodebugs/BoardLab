// Passermarken: blanke Kupferpunkte, an denen der Bestückungsautomat die Platine ausrichtet. Drei Stück je
// bestückter Seite in ein unsymmetrisches L (links oben, rechts unten, links unten), möglichst nah an die Ecken,
// mit freiem Hof ohne Kupfer und Druck. Wie bei Prüfpunkten: nur auf der Platine, nicht in den Bestückungsdaten.
// Ob ein Fertiger Passermarken verlangt, hängt vom Auftrag ab – die Werte hier sind vorsichtig gewählt.
import type { Board, Footprint, Graphic, Side, Vec2 } from '../model'
import { isFiducial, isPin } from '../model'
import { flipFootprint, nextRef, placeFootprint } from './edit'
import { spotChecker } from './freeSpot'
import { distToSegment } from '../geom'
import { cplParts } from '../export/jlc'

export const FID_LIB_ID = 'Fiducial:Fiducial_1mm_Mask2mm'
/** Pad-Durchmesser, Lötstopp-Aufweitung, freier Hof (Kupfer), Kantenabstand der Mitte, Courtyard-Radius – alles in mm */
export const FID = { pad: 1, mask: 0.5, clearance: 0.6, edge: 3, courtyard: 1.25 }
/** Kupfersteg zwischen Passermarke und fremder Bahn, der angestrebt wird (mm); 2,5 A bei 35 µm und 10 K brauchen rund 1,1 mm */
const ROOM = 1.5

/** Eingebaute Passermarke (falls die Bibliothek fehlt): 1-mm-Pad, 2-mm-Lötstopp-Öffnung, ohne Druck. */
export function fiducialFootprint(): Footprint {
  const c = { x: 0, y: 0 }
  const g: Graphic[] = [
    { layer: 'F.CrtYd', shape: { t: 'circle', c, r: FID.courtyard, w: 0.05, fill: false } },
    { layer: 'F.Fab', shape: { t: 'circle', c, r: FID.pad / 2 + FID.mask, w: 0.1, fill: false } }
  ]
  return {
    ref: 'FID', value: 'Fiducial', lib: FID_LIB_ID, at: c, rot: 0, side: 'top',
    pads: [{ num: '', type: 'smd', shape: 'circle', at: c, local: c, rot: 0, size: { x: FID.pad, y: FID.pad }, rratio: 0.25, layers: ['F.Cu', 'F.Mask'], maskGrow: FID.mask, clearance: FID.clearance, net: 0 }],
    graphics: g, localGraphics: g.map(x => ({ ...x })),
    texts: [{ layer: 'F.Fab', text: 'REF**', at: { x: 0, y: -1.7 }, rot: 0, size: 0.5, thickness: 0.08, mirror: false }],
    models: [], props: {}, dnp: false, excludeFromBom: true, excludeFromPos: true, tht: false, role: 'fiducial'
  }
}

export interface FidNeed {
  side: Side
  /** vorhandene Passermarken auf dieser Seite */
  have: number
  /** Feinraster (Pad-Mitten ≤ 0,65 mm, BGA): hier helfen Passermarken wirklich */
  fine: boolean
  fineRefs: string[]
  /** kleinster Pad-Mittenabstand der Feinraster-Teile in mm */
  pitch?: number
}

/** Kleinster Mittenabstand zweier SMD-Pads eines Bauteils. */
function padPitch(f: Footprint): number {
  const pads = f.pads.filter(p => p.type === 'smd' && isPin(p))
  let best = Infinity
  // USB-C-Buchsen führen zwei Kontakte auf dasselbe Pad: Deckungsgleiche Pads sind kein Rastermaß
  for (let a = 0; a < pads.length; a++) for (let b = a + 1; b < pads.length; b++) { const d = Math.hypot(pads[a].at.x - pads[b].at.x, pads[a].at.y - pads[b].at.y); if (d > 0.1) best = Math.min(best, d) }
  return best
}

/** Je bestückter Seite: wie viele Passermarken da sind und ob es Feinraster gibt. */
export function fiducialNeed(board: Board): FidNeed[] {
  const parts = cplParts(board), out: FidNeed[] = []
  for (const side of ['top', 'bottom'] as const) {
    const mine = parts.filter(f => f.side === side)
    if (!mine.length) continue
    const fine: { ref: string; pitch: number }[] = []
    for (const f of mine) {
      const bga = /BGA/i.test(f.lib)
      const smd = f.pads.filter(p => p.type === 'smd').length
      const pitch = smd >= 6 ? padPitch(f) : Infinity
      if (bga || pitch <= 0.65 + 1e-6) fine.push({ ref: f.ref, pitch })
    }
    fine.sort((a, b) => a.ref.localeCompare(b.ref, 'de', { numeric: true }))
    const pitch = Math.min(...fine.map(x => x.pitch))
    out.push({ side, have: board.footprints.filter(f => isFiducial(f) && f.side === side).length, fine: fine.length > 0, fineRefs: fine.map(x => x.ref), ...(isFinite(pitch) ? { pitch: Math.round(pitch * 100) / 100 } : {}) })
  }
  return out
}

export interface FidItem { at: Vec2; side: Side; corner: string }
export interface FidPlan { items: FidItem[]; notes: string[] }
export interface FidOptions {
  /** Marken je Seite (Standard 3) */
  count?: number
  /** Seiten; Standard: alle Seiten mit SMD-Bauteilen, sonst oben */
  sides?: Side[]
}

const CORNERS = ['links oben', 'rechts unten', 'links unten', 'rechts oben'] as const
const f1 = (v: number) => String(+v.toFixed(1)).replace('.', ',')

/** Vorschlag für fehlende Passermarken. Ändert nichts. */
export function fiducialPlan(board: Board, o: FidOptions = {}): FidPlan {
  const count = o.count ?? 3, items: FidItem[] = [], notes: string[] = []
  const bb = board.bbox, W = bb.maxX - bb.minX, H = bb.maxY - bb.minY, small = Math.min(W, H)
  const sides = o.sides ?? (() => { const s = fiducialNeed(board).map(n => n.side); return s.length ? s : ['top' as const] })()
  for (const side of sides) {
    const word = side === 'top' ? 'Oben' : 'Unten'
    if (side === 'bottom' && board.copperLayers.length < 2) { notes.push('Die Platine hat nur eine Kupferlage – keine Passermarken unten.'); continue }
    // Ecken von der Seite aus gesehen: unten ist links und rechts vertauscht
    const cornerAt = (c: string): Vec2 => {
      const left = c.startsWith('links') !== (side === 'bottom'), top = c.endsWith('oben')
      return { x: left ? bb.minX : bb.maxX, y: top ? bb.minY : bb.maxY }
    }
    const existing = board.footprints.filter(f => isFiducial(f) && f.side === side)
    if (existing.length >= count) { notes.push(`${word} sind schon ${existing.length} Passermarken.`); continue }
    const taken = new Set<string>()
    for (const f of existing) {
      const free = CORNERS.filter(c => !taken.has(c))
      const c = free.sort((a, b) => Math.hypot(cornerAt(a).x - f.at.x, cornerAt(a).y - f.at.y) - Math.hypot(cornerAt(b).x - f.at.x, cornerAt(b).y - f.at.y))[0]
      if (c) taken.add(c)
    }
    const layer = side === 'top' ? board.copperLayers[0] : board.copperLayers[board.copperLayers.length - 1]
    const chk = spotChecker(board, { side, layer, r: FID.pad / 2, net: 0, clearance: FID.clearance, edge: FID.edge, courtyard: FID.courtyard, mask: FID.pad / 2 + FID.mask })
    const placed: Vec2[] = existing.map(f => f.at)
    const fills = new Set(board.zones.filter(z => z.layer === layer).map(z => z.net)), foreign = board.tracks.filter(t => t.layer === layer && !fills.has(t.net))
    const roomy = (p: Vec2) => foreign.every(t => distToSegment(p, t.a, t.b) - t.w / 2 > FID.courtyard + ROOM)
    const S = Math.max(10, 0.45 * small), step = 0.25
    let missing = count - existing.length
    let failed: string[] = []
    for (const c of CORNERS) {
      if (!missing) break
      if (taken.has(c)) continue
      const k = cornerAt(c), sx = k.x === bb.minX ? 1 : -1, sy = k.y === bb.minY ? 1 : -1
      const pts: Vec2[] = []
      for (let i = 0; i * step <= S; i++) for (let j = 0; j * step <= S; j++) pts.push({ x: Math.round((k.x + sx * i * step) * 1e4) / 1e4, y: Math.round((k.y + sy * j * step) * 1e4) / 1e4 })
      pts.sort((a, b) => Math.hypot(a.x - k.x, a.y - k.y) - Math.hypot(b.x - k.x, b.y - k.y) || a.x - b.x || a.y - b.y)
      const why = new Map<string, number>()
      let hit: Vec2 | undefined
      // erst Plätze mit Luft zu fremden Bahnen: dazwischen fließt sonst der Strom einer Fläche durch einen schmalen Steg
      for (const p of [...pts.filter(roomy), ...pts]) {
        if (placed.some(q => Math.hypot(q.x - p.x, q.y - p.y) < 2 * FID.courtyard)) continue
        const r = chk.why(p)
        if (!r) { hit = p; break }
        if (r !== 'Kante' && r !== 'außerhalb der Platine') why.set(r, (why.get(r) ?? 0) + 1)
      }
      if (!hit) {
        const top = [...why].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? 'Kante'
        failed.push(`${c}: kein Platz (${top})`)
        continue
      }
      if (failed.length) { notes.push(`${word} ${failed.join(', ')} – dafür ${c}.`); failed = [] }
      items.push({ at: hit, side, corner: c }); placed.push(hit); taken.add(c); missing--
    }
    if (failed.length) notes.push(`${word} ${failed.join(', ')}.`)
    if (missing) notes.push(`${word} nur ${count - missing} von ${count} Passermarken – an den Ecken ist zu wenig Platz (Kante, Bauteile, Kupfer).`)
    // zu eng beieinander → ungenaues Ausrichten
    const all = [...existing.map(f => ({ at: f.at, name: f.ref || 'Passermarke' })), ...items.filter(i => i.side === side).map(i => ({ at: i.at, name: `neue Marke ${i.corner}` }))]
    for (let a = 0; a < all.length; a++) for (let b = a + 1; b < all.length; b++) {
      const dd = Math.hypot(all[a].at.x - all[b].at.x, all[a].at.y - all[b].at.y)
      if (dd < 0.4 * small) notes.push(`${word}: ${all[a].name} und ${all[b].name} liegen nur ${f1(dd)} mm auseinander – weiter auseinander richtet genauer aus.`)
    }
  }
  return { items, notes }
}

/** Passermarke für die Platine vorbereiten: Werte des Pads, kein Bestückungsdruck. */
function normalize(src: Footprint): Footprint {
  const silk = (l: string) => /\.SilkS$/.test(l)
  return {
    ...src,
    graphics: src.graphics.filter(g => !silk(g.layer)), localGraphics: src.localGraphics.filter(g => !silk(g.layer)), texts: src.texts.filter(t => !silk(t.layer)),
    pads: src.pads.map(p => p.type === 'np_thru' ? p : { ...p, maskGrow: FID.mask, clearance: FID.clearance, net: 0 })
  }
}

/** Setzt die vorgeschlagenen Passermarken. fp = Footprint aus der Bibliothek, sonst der eingebaute. Füllt nicht neu. */
export function applyFiducials(board: Board, plan: FidPlan, fp?: Footprint | null): Board {
  if (!plan.items.length) return board
  const src = normalize(fp ?? fiducialFootprint())
  let b = board
  for (const it of plan.items) {
    const ref = nextRef(b, 'FID')
    b = placeFootprint(b, src, it.at, 0, ref, src.value || 'Fiducial')
    const i = b.footprints.length - 1
    if (it.side === 'bottom') b = flipFootprint(b, i)
    b = { ...b, footprints: b.footprints.map((f, k) => k !== i ? f : { ...f, role: 'fiducial' as const, excludeFromBom: true, excludeFromPos: true }) }
  }
  return { ...b, edited: true }
}
