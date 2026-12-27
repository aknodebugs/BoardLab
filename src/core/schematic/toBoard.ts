// Schaltplan → Platine: fehlende Bauteile neben die Platine setzen und die Netze der Pads aus der Netzliste übernehmen.
import type { Board, Footprint, Pad, Vec2 } from '../model'
import { footprintBox, moveFootprint, placeFootprint } from '../edit/edit'
import { bareOutline } from '../contour'
import { LCSC_KEY, MAN_KEY, MPN_KEY } from '../export/jlc'
import { PinTable } from '../pinNames'
import { unitPins, type Netlist, type Schematic } from './schematic'
import { applyNetPlan, netPlan } from './netChange'

export interface SyncResult {
  board: Board
  /** Neu auf die Platine gesetzte Bauteile. */
  placed: string[]
  /** Pads, deren Netz sich geändert hat. */
  padsChanged: number
  /** Bauteile, deren Footprint nicht geladen werden konnte oder fehlt. */
  missing: { ref: string; footprint: string }[]
  /** Bauteile auf der Platine, die im Schaltplan nicht vorkommen (bleiben unverändert). */
  extra: string[]
  /** Pins des Schaltplans ohne passendes Pad im Footprint, z. B. „U1:9". */
  noPad: string[]
  /** Bauteile, die auf der Platine eine andere Bauform haben als im Schaltplan. */
  otherFootprint: string[]
  /** Was sich an Netzen und Kupfer geändert hat und geprüft werden sollte (verbundene Netze, Kurzschlüsse …) */
  notes: string[]
}

/** Leere Platine für einen neuen Entwurf (zwei Lagen, rechteckig). */
export function emptyBoard(name: string, w = 80, h = 60): Board {
  return setBoardRect({
    name, source: 'boardlab', thickness: 1.6, copperLayers: ['F.Cu', 'B.Cu'], copperThickness: { 'F.Cu': 0.035, 'B.Cu': 0.035 },
    outline: [], bbox: { minX: 0, minY: 0, maxX: w, maxY: h }, graphics: [], texts: [], tracks: [], vias: [], zones: [], footprints: [], nets: [''], warnings: []
  }, w, h)
}
/** Rechteckige Platine: Größe ändern (linke obere Ecke bleibt). Nur sinnvoll, solange der Umriss ein einfaches Rechteck ist. */
export function setBoardRect(b: Board, w: number, h: number): Board {
  const x = b.bbox.minX, y = b.bbox.minY
  const loop = [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }], old = b.outline[0]
  // Löcher und Ausfräsungen, die zu einem Bauteil gehören, bleiben bei ihm
  const bare = bareOutline(b), cuts = b.outline.filter((l, i) => i > 0 && !bare.includes(l))
  // Flächen über die ganze Platine wachsen mit; Teilflächen bleiben, wie sie sind
  const whole = (p: { outline: { x: number; y: number }[] }) => !!old && p.outline.length === old.length && p.outline.every((q, i) => Math.abs(q.x - old[i].x) < 1e-6 && Math.abs(q.y - old[i].y) < 1e-6)
  return { ...b, ...(b.pours ? { pours: b.pours.map(p => whole(p) ? { ...p, outline: loop } : p) } : {}), outline: [loop, ...cuts], bbox: { minX: x, minY: y, maxX: x + w, maxY: y + h } }
}
/** einfaches Rechteck; Ausschnitte, die ein Bauteil mitbringt (Zapfenlöcher einer Buchse), zählen nicht */
export function isRectBoard(b: Board): boolean {
  if (b.outline[0]?.length !== 4) return false
  const o = bareOutline(b)
  if (o.length !== 1 || o[0].length !== 4) return false
  const xs = new Set(o[0].map(p => p.x)), ys = new Set(o[0].map(p => p.y))
  return xs.size === 2 && ys.size === 2
}

/** Pinnamen aus den Symbolen an die Pads schreiben (Pad.pin). Ohne Symbol oder ohne Namen bleibt stehen, was die Quelldatei nannte. */
export function withPinNames(b: Board, s: Schematic | undefined = b.schematic): Board {
  const by = new Map<string, PinTable>()
  for (const y of s?.symbols ?? []) { const d = s!.defs[y.def]; if (!d || !y.ref) continue; let t = by.get(y.ref); if (!t) by.set(y.ref, t = new PinTable()); for (const p of unitPins(d, y.unit)) t.add(p.num, p.name) }
  let any = false
  const footprints = b.footprints.map(f => {
    const t = by.get(f.ref), name = (p: Pad) => p.type === 'np_thru' ? undefined : t?.get(p.num)
    if (!t?.size || !f.pads.some(p => { const n = name(p); return n && n !== p.pin })) return f
    any = true
    return { ...f, pads: f.pads.map(p => { const n = name(p); return n && n !== p.pin ? { ...p, pin: n } : p }) }
  })
  return any ? { ...b, footprints } : b
}

/**
 * Gleicht die Platine mit dem Schaltplan ab. footprints: geladene Bibliotheks-Footprints je „Bibliothek:Name".
 * Vorhandene Bauteile werden am Bezeichner erkannt und bleiben an ihrem Platz; neue landen rechts neben der Platine.
 * Ändern sich Netze, ziehen Leiterbahnen, Vias und Flächen mit (netChange.ts).
 */
export function syncToBoard(board: Board, nl: Netlist, footprints: Map<string, Footprint>): SyncResult {
  const plan = netPlan(board, nl), net = applyNetPlan(board, nl, plan)
  let b = net.board
  const placed: string[] = [], missing: SyncResult['missing'] = [], otherFootprint: string[] = []
  const bb = board.bbox
  let colX = bb.maxX + 6, y = bb.minY, colW = 0
  const colH = Math.max(40, bb.maxY - bb.minY)
  // schon früher abgelegte Bauteile rechts der Platine nicht überdecken
  for (const f of board.footprints) { const [, , x1] = footprintBox(f); if (x1 > colX - 2) colX = x1 + 4 }
  const groups = new Map<string, { part: typeof nl.parts[number]; src: Footprint }[]>()
  // Zusatzangaben und „nicht bestücken" gehen beim ersten Setzen mit; leere Werte (bewusst gelöscht) nie.
  // Teilenummern (LCSC, MPN, Hersteller): Hat das Bauteil den Schlüssel – auch bewusst leer –, gilt nur seine Angabe;
  // die eigene Nummer des Footprints (etwa eines LCSC-Footprints) fällt dann weg, auch unter anderer Schreibweise.
  const withProps = (bd: Board, i: number, part: { props?: Record<string, string>; dnp?: boolean }): Board => {
    const own = part.props ?? {}
    const props = Object.fromEntries(Object.entries(own).filter(([, v]) => v.trim()))
    const drop = [LCSC_KEY, MPN_KEY, MAN_KEY].filter(re => Object.keys(own).some(k => re.test(k.trim())))
    if (!Object.keys(props).length && !part.dnp && !drop.length) return bd
    const keep = (p: Record<string, string>) => drop.length ? Object.fromEntries(Object.entries(p).filter(([k]) => !drop.some(re => re.test(k.trim())))) : p
    return { ...bd, footprints: bd.footprints.map((f, k) => k === i ? { ...f, props: { ...keep(f.props), ...props }, ...(part.dnp ? { dnp: true } : {}) } : f) }
  }
  for (const part of nl.parts) {
    const have = b.footprints.find(f => f.ref === part.ref)
    if (have) {
      if (part.footprint && have.lib && (have.props.FootprintId ?? have.lib) !== part.footprint && have.lib.includes(':')) otherFootprint.push(part.ref)
      if (have.value !== part.value && part.value) b = { ...b, footprints: b.footprints.map(f => f === have ? { ...f, value: part.value } : f), edited: true }
      continue
    }
    const src = footprints.get(part.footprint)
    if (!src) { missing.push({ ref: part.ref, footprint: part.footprint }); continue }
    if (part.place) { const g = groups.get(part.place.group) ?? []; g.push({ part, src }); groups.set(part.place.group, g); continue }
    const i = b.footprints.length
    b = withProps(placeFootprint(b, src, { x: 0, y: 0 }, 0, part.ref, part.value), i, part)
    const [x0, y0, x1, y1] = footprintBox(b.footprints[i]), w = x1 - x0, h = y1 - y0
    if (y > bb.minY && y + h > bb.minY + colH) { colX += colW + 3; y = bb.minY; colW = 0 }
    const to: Vec2 = { x: Math.round((colX - x0) * 10) / 10, y: Math.round((y - y0) * 10) / 10 }
    b = moveFootprint(b, i, to)
    y += h + 2; colW = Math.max(colW, w)
    placed.push(part.ref)
  }
  // Schaltungsbausteine: die Bauteile einer Gruppe bleiben so zueinander stehen, wie der Baustein es vorgibt
  for (const g of groups.values()) {
    const first = b.footprints.length
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (const { part, src } of g) {
      const i = b.footprints.length
      b = withProps(placeFootprint(b, src, { x: part.place!.x, y: part.place!.y }, part.place!.rot, part.ref, part.value), i, part)
      const bx = footprintBox(b.footprints[i]); x0 = Math.min(x0, bx[0]); y0 = Math.min(y0, bx[1]); x1 = Math.max(x1, bx[2]); y1 = Math.max(y1, bx[3])
      placed.push(part.ref)
    }
    const w = x1 - x0, h = y1 - y0
    if (y > bb.minY && y + h > bb.minY + colH) { colX += colW + 3; y = bb.minY; colW = 0 }
    const d: Vec2 = { x: Math.round((colX - x0) * 10) / 10, y: Math.round((y - y0) * 10) / 10 }
    for (let i = first; i < b.footprints.length; i++) b = moveFootprint(b, i, d)
    y += h + 3; colW = Math.max(colW, w)
  }

  // Netze: vorhandene Bauteile sind schon umgestellt, neue bekommen genau das Netz ihres Pins
  const inSch = new Set(nl.parts.map(p => p.ref))
  const noPad: string[] = []
  let padsChanged = 0
  const fps = b.footprints.map((f, fi) => {
    if (!inSch.has(f.ref)) return f
    const nums = new Set(f.pads.map(p => p.num)), old = board.footprints[fi]
    for (const k of nl.pinNet.keys()) if (k.startsWith(f.ref + ':') && !nums.has(k.slice(f.ref.length + 1))) noPad.push(k)
    if (old) { f.pads.forEach((p, pi) => { if ((net.board.nets[p.net] ?? '') !== (board.nets[old.pads[pi].net] ?? '')) padsChanged++ }); return f }
    return { ...f, pads: f.pads.map(p => {
      const n = p.type === 'np_thru' ? undefined : net.netFor(nl.pinNet.get(f.ref + ':' + p.num) ?? '')
      if (!n || n === p.net) return p
      padsChanged++
      return { ...p, net: n }
    }) }
  })
  if (padsChanged || net.nets().length !== b.nets.length) b = { ...b, footprints: fps, nets: net.nets(), edited: true }
  const extra = board.footprints.filter(f => f.ref && !inSch.has(f.ref)).map(f => f.ref)
  return { board: withPinNames(b), placed, padsChanged, missing, extra, noPad, otherFootprint, notes: [...plan.notes, ...net.notes] }
}