// Bauteile von Hand setzen, viele auf einmal: absolut, an einen Pin, an eine Kante, in Reihe oder Raster, als Gruppe.
// Relative Angaben suchen sich den nächsten freien Platz (Umriss, Höfe, Sperrbereiche); absolute werden genau so gesetzt,
// Kollisionen kommen als Befund mit dem Weg, der sie löst. Rein: Platine rein, Platine raus. Maße in mm.
import { isBanned, type Board, type Cutout, type Footprint, type Pad, type Vec2 } from '../core/model'
import { flipFootprint, moveFootprint, removeItems, rotateFootprint, trackPath, type Pick } from '../core/edit/edit'
import { padOutline, pointInPoly, rotate } from '../core/geom'
import { netRules, rulesOf } from '../core/rules'
import { segSeg } from '../core/edit/copper'
import { antennaArea, isConnector, picoAntennaArea } from '../core/design/place'
import { bodyRect, boxAround, courtBox, courtRects, hull, hullIn, meetRect, mid, mouth, onBoard, padsRect, polyMeets, shiftRect, skewOf, wayOut, type Box, type Rect } from './handGeo'

export type Edge = 'left' | 'right' | 'top' | 'bottom'
export interface PlaceItem {
  refs: string[]; x?: number; y?: number; dx?: number; dy?: number; rotation?: number
  next_to?: string; side?: Edge; edge?: Edge; along?: number
  arrange?: 'row' | 'column' | 'grid' | 'group'; columns?: number; pitch?: number; gap?: number
  board_side?: 'top' | 'bottom'; lock?: boolean
}
const r2 = (v: number) => Math.round(v * 100) / 100, de = (v: number) => String(r2(v)).replace('.', ',')
const DIR: Record<Edge, Vec2> = { left: { x: -1, y: 0 }, right: { x: 1, y: 0 }, top: { x: 0, y: -1 }, bottom: { x: 0, y: 1 } }
const EDGES: Edge[] = ['left', 'right', 'top', 'bottom']
const NAME: Record<Edge, string> = { left: 'links', right: 'rechts', top: 'oben', bottom: 'unten' }

const isThru = (f: Footprint) => f.pads.some(p => p.type === 'thru' || p.type === 'np_thru')
/** Liegt das Bauteil (noch) neben der Platine? */
export const parked = (b: Board, f: Footprint) => !(f.pads.length ? f.pads.map(p => p.at) : [f.at]).some(c => c.x >= b.bbox.minX && c.x <= b.bbox.maxX && c.y >= b.bbox.minY && c.y <= b.bbox.maxY)
const partBans = (b: Board) => (b.pourCutouts ?? []).filter(c => c.poly.length >= 3 && isBanned(c, 'part'))
const banHits = (c: Cutout, f: Pick2) => c.part !== f.ref && (c.layer === '*' || (c.layer.startsWith('B') ? 'bottom' : 'top') === f.side)
type Pick2 = { ref: string; side: string }

/** Teile, die zusammen starr bewegt werden, in einer festen Drehung */
interface Unit { court: { r: Rect; ref: string; side: string; thru: boolean }[]; /** Körper und Pads */ body: Rect[]; /** Pads mit Abstand zur Kante */ pads: Rect[] }
const unitOf = (fps: Footprint[], edgeGap: number): Unit => ({
  court: fps.flatMap(f => courtRects(f).map(r => ({ r, ref: f.ref, side: f.side as string, thru: isThru(f) }))), body: fps.map(bodyRect), pads: fps.map(f => padsRect(f, edgeGap)).filter((p): p is Rect => !!p)
})

export interface PlaceOutcome { board: Board; moved: string[]; /** Einträge ohne Platz, mit Grund und Abhilfe */ failed: string[]; notes: string[]; tracksRemoved: number; netsToRoute: number[]; pinDistance: Record<string, number> }

/** Bahnen bis zum nächsten Pad oder Abzweig entfernen, die an diesen Bauteilen hängen */
export function detach(b: Board, refs: Set<string>): { board: Board; removed: number; nets: number[] } {
  const pads = b.footprints.filter(f => refs.has(f.ref)).flatMap(f => f.pads.filter(p => p.net > 0 && p.type !== 'np_thru')), tr = new Set<number>(), vi = new Set<number>(), nets = new Set<number>()
  for (const p of pads) {
    const poly = padOutline(p, 0.01), on = (q: Vec2) => pointInPoly(q.x, q.y, poly)
    b.tracks.forEach((t, i) => { if (t.net !== p.net || tr.has(i) || (p.type !== 'thru' && !p.layers.includes(t.layer)) || !(on(t.a) || on(t.b))) return; const path = trackPath(b, i); path.tracks.forEach(k => tr.add(k)); path.vias.forEach(k => vi.add(k)); nets.add(t.net) })
  }
  if (!tr.size) return { board: b, removed: 0, nets: [] }
  return { board: removeItems(b, [...[...tr].map(i => ({ k: 'track' as const, i })), ...[...vi].map(i => ({ k: 'via' as const, i }))] as Pick[]), removed: tr.size, nets: [...nets] }
}

/** Bahnen, die noch das alte Netz führen, an oder quer über Pads mit neuem Netz: Sie schlössen beide Netze kurz. Entfernt bis zum nächsten Pad oder Abzweig */
export function detachForeign(b: Board, pads: Pad[]): { board: Board; nets: number[] } {
  const tr = new Set<number>(), vi = new Set<number>(), nets = new Set<number>()
  for (const p of pads) {
    const poly = padOutline(p, 0.01), touch = (a: Vec2, z: Vec2, r: number) => pointInPoly(a.x, a.y, poly) || pointInPoly(z.x, z.y, poly) || poly.some((v, k) => segSeg(a, z, v, poly[(k + 1) % poly.length]).d < r)
    b.tracks.forEach((t, i) => { if (t.net === p.net || tr.has(i) || (p.type !== 'thru' && !p.layers.includes(t.layer)) || !touch(t.a, t.b, t.w / 2)) return; const path = trackPath(b, i); path.tracks.forEach(k => tr.add(k)); path.vias.forEach(k => vi.add(k)); nets.add(t.net) })
    b.vias.forEach((v, i) => { if (v.net !== p.net && !vi.has(i) && touch(v.at, v.at, v.d / 2)) { vi.add(i); nets.add(v.net) } })
  }
  if (!tr.size && !vi.size) return { board: b, nets: [] }
  return { board: removeItems(b, [...[...tr].map(i => ({ k: 'track' as const, i })), ...[...vi].map(i => ({ k: 'via' as const, i }))] as Pick[]), nets: [...nets] }
}

/** Fremde Bahnen und Vias, auf denen Pads dieser Bauteile jetzt liegen (oder zu nah daran): samt Weg bis zum nächsten Pad oder Abzweig. Ohne das gäbe es Kurzschlüsse. */
export function underPads(b: Board, refs: Set<string>): { picks: Pick[]; tracks: number; nets: number[] } {
  const nr = netRules(b), tr = new Set<number>(), vi = new Set<number>(), nets = new Set<number>()
  const near = (p: Vec2, q: Vec2, poly: Vec2[], d: number) => pointInPoly(p.x, p.y, poly) || poly.some((v, i) => segSeg(p, q, v, poly[(i + 1) % poly.length]).d < d)
  for (const p of b.footprints.filter(f => refs.has(f.ref) && !parked(b, f)).flatMap(f => f.pads)) {
    const thru = p.type === 'thru' || p.type === 'np_thru', poly = padOutline(p, 0)
    const room = (n: number) => Math.max(rulesOf(b).clearance, nr[n]?.clearance ?? 0, nr[p.net]?.clearance ?? 0) - 1e-3
    b.tracks.forEach((t, i) => {
      if (tr.has(i) || (t.net === p.net && p.net > 0) || !(thru || p.layers.includes(t.layer)) || !near(t.a, t.b, poly, t.w / 2 + room(t.net))) return
      const path = trackPath(b, i); path.tracks.forEach(k => tr.add(k)); path.vias.forEach(k => vi.add(k)); nets.add(t.net)
    })
    b.vias.forEach((v, i) => { if (vi.has(i) || (v.net === p.net && p.net > 0) || !near(v.at, v.at, poly, v.d / 2 + room(v.net))) return; vi.add(i); nets.add(v.net) })
  }
  return { picks: [...[...tr].map(i => ({ k: 'track' as const, i })), ...[...vi].map(i => ({ k: 'via' as const, i }))], tracks: tr.size, nets: [...nets] }
}

/** pinOf: "U1.3", "U1:SDA" oder "U1" → Bauteil und Pads */
export type PinOf = (spec: string) => { ref: string; pads: string[] | null }

export function placeParts(b0: Board, items: PlaceItem[], pinOf: PinOf, keepTracks = false): PlaceOutcome {
  const errors: string[] = [], notes: string[] = [], pinDistance: Record<string, number> = {}
  const idx = new Map(b0.footprints.map((f, i) => [f.ref, i] as const)), edge = rulesOf(b0).edge
  const all = items.flatMap(i => i.refs), todo = new Set(all)
  const dup = [...new Set(all.filter((r, i) => all.indexOf(r) !== i))]
  if (dup.length) errors.push(`${dup.join(', ')}: mehrfach genannt – jedes Bauteil nur in einem Eintrag.`)
  for (const [k, it] of items.entries()) {
    const at = `items[${k}] (${it.refs.join(', ') || 'ohne refs'})`
    if (!it.refs.length) errors.push(`${at}: refs fehlt, z. B. ["C1"] oder ["R1-R4"].`)
    const miss = it.refs.filter(r => !idx.has(r)); if (miss.length) errors.push(`${at}: ${miss.join(', ')} liegt nicht auf der Platine${b0.schematic?.symbols.some(y => miss.includes(y.ref)) ? ' (steht im Schaltplan, dort fehlt der Footprint: schematic_apply parts [{ref, footprint}])' : ' – vorhandene Bezeichner nennt list_components'}.`)
    const fest = it.refs.filter(r => idx.has(r) && b0.footprints[idx.get(r)!].locked)
    if (fest.length && it.lock !== false) errors.push(`${at}: ${fest.join(', ')} ist festgesetzt. Mit lock: false im selben Eintrag lösen und bewegen.`)
    const ways = [it.next_to !== undefined && 'next_to', it.edge !== undefined && 'edge', (it.x !== undefined || it.y !== undefined) && 'x/y', (it.dx !== undefined || it.dy !== undefined) && 'dx/dy'].filter(Boolean)
    if (ways.length > 1) errors.push(`${at}: ${ways.join(' und ')} schließen sich aus – genau einen Weg angeben.`)
    if (!ways.length && it.rotation === undefined && !it.board_side && it.lock === undefined && !it.arrange) errors.push(`${at}: kein Ziel. Angeben: next_to "U1.3", edge "left", x und y, dx/dy oder rotation.`)
    if (it.refs.length > 1 && (it.x !== undefined || it.y !== undefined) && !it.arrange) errors.push(`${at}: mehrere Bauteile auf denselben Punkt? arrange angeben: row, column, grid oder group (gegenseitige Lage behalten).`)
    if (it.arrange === 'grid' && !it.columns) errors.push(`${at}: arrange "grid" braucht columns (Zahl der Spalten).`)
  }
  if (errors.length) throw new Error(errors.join('\n'))

  let b = b0
  const lost = new Set<string>()
  const tracks = keepTracks ? { board: b, removed: 0, nets: [] as number[] } : detach(b, new Set(items.filter(i => i.x !== undefined || i.y !== undefined || i.dx || i.dy || i.next_to || i.edge || i.rotation !== undefined || i.arrange || i.board_side).flatMap(i => i.refs)))
  b = tracks.board
  const put = (fps: Footprint[]) => {
    // Bauteil samt zugehörigen Sperrbereichen und 3D-Modell über die normalen Bearbeitungsschritte an die gefundene Lage bringen
    for (const f of fps) {
      const i = idx.get(f.ref)!
      if (b.footprints[i].side !== f.side) b = flipFootprint(b, i)
      const turn = f.rot - b.footprints[i].rot; if (Math.abs(turn % 360) > 1e-6) b = rotateFootprint(b, i, turn)
      b = moveFootprint(b, i, { x: f.at.x - b.footprints[i].at.x, y: f.at.y - b.footprints[i].at.y })
    }
  }
  /** ein paar Teile für sich bewegen, ohne die Platine anzufassen */
  const solo = (fps: Footprint[], f: (m: Board, i: number) => Board): Footprint[] => { let m: Board = { ...b, footprints: fps, models3d: undefined, pourCutouts: undefined }; fps.forEach((_, i) => { m = f(m, i) }); return m.footprints }
  const moveAll = (fps: Footprint[], d: Vec2) => solo(fps, (m, i) => moveFootprint(m, i, d))
  const turnGroup = (fps: Footprint[], deg: number) => { if (!deg) return fps; const c = mid(hull(fps.map(courtBox))); return solo(fps, (m, i) => { const p = m.footprints[i].at, q = rotate({ x: p.x - c.x, y: p.y - c.y }, deg); return moveFootprint(rotateFootprint(m, i, deg), i, { x: c.x + q.x - p.x, y: c.y + q.y - p.y }) }) }
  const turnTo = (fps: Footprint[], rot: number) => solo(fps, (m, i) => rotateFootprint(m, i, rot - m.footprints[i].rot))
  /** Teile nebeneinander legen; align = Kante, an der sie bündig liegen */
  const lay = (fps: Footprint[], it: PlaceItem, how: 'row' | 'column' | 'grid', align?: Edge): Footprint[] => {
    const cols = how === 'row' ? fps.length : how === 'column' ? 1 : it.columns!, gap = it.gap ?? (align ? 1 : 0.2), bx = fps.map(courtBox), n = Math.ceil(fps.length / cols)
    const wide = Array.from({ length: cols }, (_, c) => Math.max(...bx.filter((_, i) => i % cols === c).map(q => q[2] - q[0]))), high = Array.from({ length: n }, (_, r) => Math.max(...bx.filter((_, i) => Math.floor(i / cols) === r).map(q => q[3] - q[1])))
    const pos = (sizes: number[]) => { let v = 0; return sizes.map((s, i) => { const c = it.pitch ? i * it.pitch : v + s / 2; v += s + gap; return c }) }
    const cx = pos(wide), cy = pos(high)
    return solo(fps, (m, i) => {
      const q = align ? bodyRect(m.footprints[i]).aabb : bx[i], c = mid(bx[i]), to = { x: cx[i % cols], y: cy[Math.floor(i / cols)] }
      const d = { x: to.x - c.x, y: to.y - c.y }
      // an der Kante bündig: Körper aller Teile auf dieselbe Linie
      if (align === 'left') d.x = -q[0]; else if (align === 'right') d.x = -q[2]; else if (align === 'top') d.y = -q[1]; else if (align === 'bottom') d.y = -q[3]
      return moveFootprint(m, i, d)
    })
  }
  const obstacles = (skip: Set<string>) => b.footprints.filter(f => f.ref && !skip.has(f.ref) && !parked(b, f)).flatMap(f => courtRects(f).map(r => ({ ref: f.ref, r, side: f.side as string, thru: isThru(f) })))
  type Ob = ReturnType<typeof obstacles>[number]
  const bans = partBans(b0)
  const blocker = (u: Unit, d: Vec2, obs: Ob[], over = false): string | null => {
    if ((!over && !u.body.every(r => onBoard(b, shiftRect(r, d)))) || !u.pads.every(r => onBoard(b, shiftRect(r, d)))) return 'Platinenrand'
    for (const c of u.court) {
      const r = shiftRect(c.r, d)
      for (const o of obs) if ((o.side === c.side || o.thru || c.thru) && meetRect(r, o.r)) return o.ref
      for (const k of bans) if (banHits(k, c) && !todoPart(k) && polyMeets(k.poly, r)) return k.part ? `Sperrbereich von ${k.part}` : 'Sperrbereich'
    }
    return null
  }
  // Sperrbereiche von Teilen, die in diesem Aufruf erst noch gesetzt werden, zählen an der alten Stelle nicht
  const todoPart = (k: Cutout) => !!k.part && todo.has(k.part)

  /** Lagen neben einem Pin oder Bauteil durchsuchen, die beste freie nehmen */
  const beside = (fps: Footprint[], it: PlaceItem, group: boolean) => {
    const t = pinOf(it.next_to!), tf = b.footprints[idx.get(t.ref) ?? -1]
    if (!tf) throw new Error(`next_to "${it.next_to}": ${t.ref} liegt nicht auf der Platine.`)
    if (parked(b, tf) || todo.has(t.ref)) throw new Error(`next_to "${it.next_to}": ${t.ref} hat selbst noch keinen Platz. ${t.ref} zuerst setzen (im selben Aufruf weiter vorn in items).`)
    // im System des Ziels rechnen: An einem Teil auf einem schrägen Arm richten sich auch die Kleinteile schräg aus
    const phi = skewOf(tf.rot), into = (p: Vec2) => phi ? rotate(p, -phi) : p, back = (p: Vec2) => phi ? rotate(p, phi) : p
    const pins = t.pads ? tf.pads.filter(p => t.pads!.includes(p.num)) : [], gap = it.gap ?? 0.15, rects = courtRects(tf).map(r => r.box), own = tf.pads.filter(p => p.net > 0)
    const pinAt = pins.length ? into(pins[0].at) : mid(hull(rects))
    // Hof mit Flügeln (Funkmodul): Es zählt das Stück, in dem der Pin liegt
    const tb = rects.find(r => pinAt.x >= r[0] - 0.01 && pinAt.x <= r[2] + 0.01 && pinAt.y >= r[1] - 0.01 && pinAt.y <= r[3] + 0.01) ?? hull(rects)
    // Seite, zu der der Pin zeigt: die nächste Gehäusekante
    const dist = (e: Edge) => e === 'left' ? pinAt.x - tb[0] : e === 'right' ? tb[2] - pinAt.x : e === 'top' ? pinAt.y - tb[1] : tb[3] - pinAt.y
    // side meint die Platine: bei schrägem Ziel die Richtung, die ihr am nächsten kommt
    const facing = (e: Edge) => { const o = back(DIR[e]), w = DIR[it.side!]; return o.x * w.x + o.y * w.y }
    const first = Math.min(...EDGES.map(dist)), dirs = it.side ? [[...EDGES].sort((p, q) => facing(q) - facing(p))[0]] : EDGES, obs = obstacles(new Set([...todo]))
    const rots = group ? [it.arrange === 'group' ? it.rotation ?? 0 : 0] : it.rotation !== undefined ? [it.rotation] : [0, 90, 180, 270].map(k => k + phi)
    const cands: { cost: number; u: Unit; d: Vec2; fps: Footprint[]; near: number }[] = []
    for (const [ri, rot] of rots.entries()) {
      const g = group ? turnGroup(fps, rot) : turnTo(fps, rot), u = unitOf(g, edge), up = g.flatMap(f => f.pads.filter(p => p.net > 0 && p.type !== 'np_thru')), ua = hullIn(u.court.map(c => c.r), phi)
      // Partner: Pads mit demselben Netz; das zum gewünschten Pin zählt am meisten
      const main = pins.length ? up.filter(p => pins.some(q => q.net > 0 && q.net === p.net)) : [], centre = back(mid(ua)), key = into(main[0]?.at ?? centre)
      const wire = (d: Vec2) => {
        let c = pins.length ? Math.min(...(main.length ? main.map(p => p.at) : [centre]).flatMap(p => pins.map(q => Math.hypot(p.x + d.x - q.at.x, p.y + d.y - q.at.y)))) : 0
        const near = c, w = pins.length ? 0.2 : 1; let n = 0, s = 0
        for (const p of up) { if (main.includes(p)) continue; let m = Infinity; for (const q of own) if (q.net === p.net) m = Math.min(m, Math.hypot(p.at.x + d.x - q.at.x, p.at.y + d.y - q.at.y)); if (m < Infinity) { s += m; n++ } }
        if (n) c += w * s / n; else if (!pins.length) { const z = back(pinAt); c += Math.hypot(centre.x + d.x - z.x, centre.y + d.y - z.y) }
        return { c, near }
      }
      for (const e of dirs) {
        const o = DIR[e], flat = o.x !== 0, base = { x: e === 'left' ? tb[0] - gap - ua[2] : e === 'right' ? tb[2] + gap - ua[0] : pinAt.x - key.x, y: e === 'top' ? tb[1] - gap - ua[3] : e === 'bottom' ? tb[3] + gap - ua[1] : pinAt.y - key.y }
        const span = Math.max(6, (flat ? tb[3] - tb[1] : tb[2] - tb[0]) / 2 + 3)
        for (let s = 0; s <= 8; s += 0.25) for (let t0 = -span; t0 <= span + 1e-9; t0 += 0.25) {
          const t1 = Math.abs(t0) < 0.1 ? 0 : t0, d = back({ x: base.x + o.x * s + (flat ? 0 : t1), y: base.y + o.y * s + (flat ? t1 : 0) }), w = wire(d)
          // Vorrang: kurzer Weg, auf Höhe des Pins, auf seiner Seite des Gehäuses
          cands.push({ cost: w.c + 0.15 * Math.abs(t1) + 0.4 * s + (pins.length ? 0.8 * (dist(e) - first) : 0) + ri * 0.01, u, d, fps: g, near: w.near })
        }
      }
    }
    cands.sort((p, q) => p.cost - q.cost)
    const block = new Map<string, number>()
    for (const c of cands) { const why = blocker(c.u, c.d, obs); if (!why) return { fps: moveAll(c.fps, c.d), near: pins.length && c.fps.some(f => f.pads.some(p => pins.some(q => q.net > 0 && q.net === p.net))) ? c.near : undefined }; block.set(why, (block.get(why) ?? 0) + 1) }
    throw new Error(`${it.refs.join(', ')}: neben ${it.next_to}${it.side ? ' ' + NAME[it.side] : ''} ist im Umkreis von 8 mm kein freier Platz. Im Weg: ${[...block].sort((p, q) => q[1] - p[1]).slice(0, 3).map(x => x[0]).join(', ')}. Diese zuerst versetzen${it.side ? ', side weglassen' : ''}${it.rotation !== undefined ? ', rotation weglassen' : ''} oder board_side "bottom".`)
  }
  /** An eine Kante: Steckseite nach außen, bündig; auf runden Umrissen so weit nach innen, bis alles auf der Platine liegt */
  const atEdge = (fps: Footprint[], it: PlaceItem, group: boolean) => {
    const e = it.edge!, flat = e === 'left' || e === 'right', bb = b.bbox
    const oriented = group ? turnGroup(fps, it.rotation ?? 0) : fps.map(f => {
      if (it.rotation !== undefined) return turnTo([f], it.rotation)[0]
      const four = [0, 90, 180, 270].map(k => turnTo([f], f.rot + k)[0]), hit = four.find(g => mouth(g) === e); if (hit) return hit
      // ohne Steckseite: lange Seite an die Kante
      const q = courtBox(f), along = (q[3] - q[1] >= q[2] - q[0]) === flat; return along ? f : four[1]
    })
    const g = oriented.length > 1 && !group ? lay(oriented, it, it.arrange === 'grid' ? 'grid' : flat ? 'column' : 'row', it.arrange === 'grid' ? undefined : e) : oriented, u = unitOf(g, edge), c = mid(hullIn(u.court.map(x => x.r), 0)), body = hull(u.body.map(x => x.aabb)), obs = obstacles(todo)
    const mouthed = g.some(f => mouth(f) === e && (isConnector(f) || !!antennaArea(f))), inset = mouthed ? it.gap ?? 0 : it.gap ?? 0.5
    const want = it.along ?? (flat ? (bb.minY + bb.maxY) / 2 : (bb.minX + bb.maxX) / 2), len = flat ? bb.maxY - bb.minY : bb.maxX - bb.minX, half = (flat ? bb.maxX - bb.minX : bb.maxY - bb.minY) * 0.75
    let why = 'Platinenrand'
    for (let k = 0; k * 0.25 <= len; k++) for (const s of k ? [k * 0.25, -k * 0.25] : [0]) {
      if (it.along !== undefined && Math.abs(s) > 0.01) continue
      for (let inn = inset; inn <= half; inn += 0.1) {
        const d = flat ? { x: e === 'left' ? bb.minX + inn - body[0] : bb.maxX - inn - body[2], y: want + s - c.y } : { x: want + s - c.x, y: e === 'top' ? bb.minY + inn - body[1] : bb.maxY - inn - body[3] }
        const w = blocker(u, d, obs, inset < 0)
        if (!w) { if (inn > inset + 0.35) notes.push(`${it.refs.join(', ')} steht ${de(inn)} mm hinter der äußersten Kante ${NAME[e]} (Umriss oder Abstand der Pads zur Kante).`); return moveAll(g, d) }
        if (w !== 'Platinenrand') { why = w; break }
      }
    }
    throw new Error(`${it.refs.join(', ')}: an der Kante ${NAME[e]}${it.along !== undefined ? ` bei ${de(it.along)} mm` : ''} ist kein Platz (im Weg: ${why}). ${it.along !== undefined ? 'along weglassen (sucht den nächsten freien Platz), ' : ''}andere Kante, Platine größer (set_outline) oder ${why === 'Platinenrand' ? 'kleinere Bauform' : why + ' versetzen'}.`)
  }

  for (const it of items) {
    const moves = it.x !== undefined || it.y !== undefined || it.dx !== undefined || it.dy !== undefined || !!it.next_to || !!it.edge || it.rotation !== undefined || !!it.arrange || !!it.board_side
    let fps = it.refs.map(r => b.footprints[idx.get(r)!])
    try {
      if (moves) {
        if (it.board_side) fps = solo(fps, (m, i) => m.footprints[i].side === it.board_side ? m : flipFootprint(m, i))
        const group = it.arrange === 'group', set = it.arrange && !group
        const place = (g: Footprint[]) => {
          if (it.next_to) { const r = beside(g, it, group || (set && g.length > 1) || false); put(r.fps); if (r.near !== undefined) pinDistance[g.map(f => f.ref).join(', ')] = r2(r.near); return }
          if (it.edge) { put(atEdge(g, it, group)); return }
          let t = it.rotation === undefined || (set && !group) ? g : group ? turnGroup(g, it.rotation) : turnTo(g, it.rotation)
          if (it.dx !== undefined || it.dy !== undefined) t = moveAll(t, { x: it.dx ?? 0, y: it.dy ?? 0 })
          else if (it.x !== undefined || it.y !== undefined) {
            // Reihe und Raster: x/y ist die Mitte des ersten Teils; Gruppe: Mitte der Gruppe; einzeln: Ursprung wie in list_components
            const from = group ? mid(hull(t.map(courtBox))) : set ? mid(courtBox(t[0])) : t[0].at
            t = moveAll(t, { x: (it.x ?? from.x) - from.x, y: (it.y ?? from.y) - from.y })
          } else if (set) { const c1 = mid(hull(t.map(courtBox))), was = mid(hull(it.refs.map(r => courtBox(b.footprints[idx.get(r)!])))); t = moveAll(t, { x: was.x - c1.x, y: was.y - c1.y }) }
          put(t)
        }
        if (set && !it.edge) place(lay(it.rotation !== undefined ? turnTo(fps, it.rotation) : fps, { ...it }, it.arrange as 'row' | 'column' | 'grid'))
        else if (it.next_to && !group) for (const f of fps) { place([f]); todo.delete(f.ref) }
        else if (it.edge || group) place(fps)
        else for (const f of fps) place([f])
      }
    } catch (e) { errors.push((e as Error).message); it.refs.forEach(r => { todo.delete(r); lost.add(r) }); continue }
    if (it.lock !== undefined) b = { ...b, footprints: b.footprints.map(f => it.refs.includes(f.ref) ? { ...f, locked: it.lock || undefined } : f), edited: true }
    it.refs.forEach(r => todo.delete(r))
  }
  // was geht, steht; nur wenn nichts ging, ist es ein Fehler
  if (errors.length === items.length) throw new Error(errors.join('\n'))
  // Antennenfeld von Funkmodulen: der Sperrbereich gehört zum Modul und zieht ab jetzt mit ihm mit
  for (const r of all) if (!lost.has(r)) {
    const f = b.footprints[idx.get(r)!], poly = antennaArea(f) ?? picoAntennaArea(f); if (!poly || parked(b, f)) continue
    b = { ...b, pourCutouts: [...(b.pourCutouts ?? []).filter(c => c.part !== r), { layer: '*', poly, keepout: true, bans: ['track', 'via', 'pad', 'pour', 'part'], part: r }] }
    notes.push(`${r}: Antennenfeld gesperrt (kein Kupfer, keine Bauteile).`)
  }
  const hit = underPads(b, new Set(all.filter(r => !lost.has(r)))), names = hit.nets.map(n => b.nets[n]).filter(Boolean).join(', ')
  if (hit.picks.length) {
    if (keepTracks) notes.push(`Pads liegen auf fremden Bahnen (${names}): mit reroute_nets neu verlegen, sonst Kurzschluss.`)
    else { b = removeItems(b, hit.picks); notes.push(`Fremde Bahnen unter den neuen Pads gelöst: ${names}.`) }
  }
  return { board: b, moved: all.filter(r => !lost.has(r)), failed: errors, notes, tracksRemoved: tracks.removed + (keepTracks ? 0 : hit.tracks), netsToRoute: [...new Set([...tracks.nets, ...(keepTracks ? [] : hit.nets)])].filter(n => n > 0), pinDistance }
}

/** Was an der Anordnung nicht stimmt, je Befund mit dem Weg, der ihn löst. refs = nur Befunde mit diesen Bauteilen. */
export function placementProblems(b: Board, refs?: Set<string>): string[] {
  const list = b.footprints.filter(f => f.ref && !parked(b, f)).map(f => ({ f, ref: f.ref, side: f.side as string, rects: courtRects(f), thru: isThru(f) })), out: string[] = [], mine = (...r: string[]) => !refs || r.some(x => refs.has(x))
  const area = (x: Rect[]) => x.reduce((s, r) => s + (r.box[2] - r.box[0]) * (r.box[3] - r.box[1]), 0)
  for (let i = 0; i < list.length; i++) for (let k = i + 1; k < list.length; k++) {
    const A = list[i], B = list[k]
    if (!mine(A.ref, B.ref) || !(A.side === B.side || A.thru || B.thru)) continue
    const hit = A.rects.flatMap(p => B.rects.filter(q => meetRect(p, q)).map(q => [p, q] as const))[0]; if (!hit) continue
    // bewegt wird das Teil aus diesem Aufruf, sonst das kleinere, nie ein festgesetztes
    const moveA = B.f.locked || (!A.f.locked && (refs && refs.has(A.ref) !== refs.has(B.ref) ? refs.has(A.ref) : area(A.rects) < area(B.rects))), d = moveA ? wayOut(hit[1], hit[0]) : wayOut(hit[0], hit[1])
    out.push(`${A.ref} und ${B.ref} überlappen: ${(moveA ? A : B).ref} mit ${[Math.abs(d.x) > 0.005 && `dx ${de(d.x)}`, Math.abs(d.y) > 0.005 && `dy ${de(d.y)}`].filter(Boolean).join(', ')} mm verschieben.`)
  }
  const edge = rulesOf(b).edge
  for (const p of list) {
    if (!mine(p.ref)) continue
    const pads = padsRect(p.f, edge), near = !!pads && !onBoard(b, pads)
    // Stecker, Drehknopf und Schalter dürfen mit dem Körper über die Kante ragen, wenn ihre Pads auf der Platine liegen
    if (!onBoard(b, bodyRect(p.f)) && (near || !(isConnector(p.f) || /^(RV|SW|P|EC)\d/i.test(p.ref)))) out.push(`${p.ref} ragt über den Platinenrand: nach innen verschieben oder edge benutzen.`)
    else if (near) out.push(`${p.ref}: Pads liegen näher als ${de(edge)} mm an der Kante – etwas nach innen verschieben.`)
    for (const k of partBans(b)) if (banHits(k, p) && p.rects.some(q => polyMeets(k.poly, q))) out.push(`${p.ref} steht im Sperrbereich${k.part ? ` von ${k.part}` : ''}: verschieben.`)
  }
  return out
}
