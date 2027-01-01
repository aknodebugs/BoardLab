// Anordnung der ganzen Platine: Rollen (roles.ts) → Einheiten am Pin (cells.ts) → Grundriss (floor.ts) → auf die Platine
// übertragen. Mehrere Varianten (Startwert, Seitenverhältnis) werden gerechnet und nach Kosten sortiert; verlegt und
// ausgewählt wird in variants.ts. Rein und wiederholbar: gleiche Platine und gleiche Optionen = gleiches Ergebnis.
import type { Board, Cutout, Footprint, Vec2 } from '../../model'
import { isBanned, isFiducial, isTestPoint } from '../../model'
import { bodyBox, footprintBox, moveFootprint, rotateFootprint } from '../../edit/edit'
import { padOutline, polyArea, rotate } from '../../geom'
import { bareOutline } from '../../contour'
import { ipc2221Width } from '../../checks'
import { emptyRect } from '../../quality/placeMetrics'
import { netCurrents } from '../../current/ampacity'
import { isRectBoard, setBoardRect } from '../../schematic/toBoard'
import { antennaArea, boxInOutline, isConnector, mouthOf, picoAntennaArea, placeGroups, r3, seedOf, type PlaceJoin, type PlaceResult, type Side } from '../place'
import { buildCells, type Cell, type Held, type Placed } from './cells'
import { floorplan, turnTo, type Area, type State, type Unit, type UnitG } from './floor'
import { maskOf, partBoxes, partGeo, shiftBox, unite, type Box, type PartG, type Rot } from './geo'
import { analyse, type Roles } from './roles'

export interface LayoutOptions {
  /** Mindestabstand zwischen Einheiten (mm) */ gap?: number
  /** Rand zwischen Bauteil und Kante (mm) */ margin?: number
  /** Platine an die Bauteile anpassen; false = Umriss bleibt */ fit?: boolean
  /** bei fit: nur dieses Maß festhalten */ width?: number; height?: number
  aspect?: number; seed?: number; join?: PlaceJoin[]
  /** Bauteile, die stehen bleiben */ fixed?: string[]
  /** Kante je Stecker (Bezeichner → Seite) */ edges?: Record<string, Side>
  /** Zahl der Varianten */ variants?: number; /** erst ab dieser rechnen: Die davor liegen schon vor (gleiche Platine, gleiche Vorgaben) */ from?: number; /** Flächenfaktor daraus (LayoutResult.known) */ known?: number
  /** Befestigungslöcher dürfen in die Ecken gesetzt werden, auch wenn das Maß feststeht (sonst bleiben sie dann stehen) */ holesFree?: boolean
  /** Lochbild eines vorhandenen Rahmens: Abstand der vier Löcher in mm, bleibt auch, wenn die Platine wächst (dann als starre Gruppe verschiebbar) */ holePitch?: number
  /** Motoranschlüsse (Index der Bauteile), die je an eine Ecke bzw. einen Arm gehören */ arms?: number[]
  /** Rechenaufwand für alle Varianten (Einheiten aus floor.ts); mindestens eine wird immer gerechnet. Keine Uhr: gleiche Platine, gleiche Anordnung */ work?: number
  onProgress?: (text: string) => void
  shouldStop?: () => boolean
}
export interface LayoutResult extends PlaceResult {
  cost: number; wire: number; crossings: number
  /** false = etwas überdeckt sich oder ragt über die Platine (sie ist zu klein) */
  clean: boolean
  /** Bauteile, die sich überdecken („C1/J8") – nur wenn die Anordnung nicht aufgeht */ overlaps?: string[]
  aspect: number; seed: number
  /** Flächenfaktor, mit dem die Suche nach der Größe weitergeht */ known?: number
  /** Rechenaufwand des ganzen Aufrufs */ work?: number
}

interface Item { unit: Unit; parts: Placed[]; refs: string[]; hole?: boolean }
const turn = (p: Placed, k: number): Placed => { const q = rotate({ x: p.x, y: p.y }, k * 90); return { fi: p.fi, d: ((p.d + k) % 4) as Rot, x: q.x, y: q.y } }
const boxTurn = (b: Box, k: number): Box => { const p = rotate({ x: b[0], y: b[1] }, k * 90), q = rotate({ x: b[2], y: b[3] }, k * 90); return [Math.min(p.x, q.x), Math.min(p.y, q.y), Math.max(p.x, q.x), Math.max(p.y, q.y)] }
/** Streifen hinter dem USB-Schutz (mm): zwei Bahnen 0,3 mm, Spalt und Abstände nach beiden Seiten */
const PAIR_STRIP = 1.3
/** Höhe des freien Streifens hinter einer Schraubklemme (mm), auch in cells.ts */
export const LABEL_STRIP = 1.5
/** Abstand neben einem Bedientaster (mm): 0,8 mm hoher Aufdruck und Luft zu beiden Seiten */
const KEY_GAP = 1.7
/** Platz hinter einer Stiftleiste für fünf Zeichen in 0,8 mm Schrift (mm) */
const HEADER_STRIP = 3.4
/** Kupferstreifen zwischen Steckerpads und Kante auf Platinen mit Armen (mm): 2,7 A bei 35 µm und 10 K brauchen 1,2 mm, dazu Abstände zu Pad und Kante */
const ARM_STRIP = 2.4
/** Zuschlag je mm² des größten leeren Rechtecks über 8 % der Fläche: bei fast gleichen Wegen gewinnt die Anordnung ohne Loch */
const EMPTY = 0.16
/** Reihe aus Tastern und LEDs höchstens so lang (mm), sonst getrennt */
const ROW_MAX = 34

/** Reihenfolge der Varianten: saubere zuerst, dann nach Kosten */
export const better = (a: LayoutResult, b: LayoutResult) => Number(b.clean) - Number(a.clean) || a.outside.length + (a.overlaps?.length ?? 0) - b.outside.length - (b.overlaps?.length ?? 0) || a.cost - b.cost

/** Alle Varianten, beste zuerst. */
export function layoutVariants(board: Board, o: LayoutOptions = {}): LayoutResult[] {
  const stop = () => !!o.shouldStop?.()
  const fit = o.fit ?? true, gap = Math.max(0.2, o.gap ?? 0.8), margin = o.margin ?? 1
  const cache = new Map<number, PartG[]>(), geo = (fi: number) => { let g = cache.get(fi); if (!g) cache.set(fi, g = partGeo(board, fi)); return g }
  const at = (ref: string) => board.footprints.findIndex(f => f.ref === ref)
  const bb = board.bbox, W0 = bb.maxX - bb.minX, H0 = bb.maxY - bb.minY
  let inRow = 0
  // Zapfenlöcher und Schlitze wandern mit ihrem Bauteil; am alten Platz stünden sie den anderen im Weg
  const plain = isRectBoard(board), bare = bareOutline(board)
  let items: Item[] = [], units: Unit[] = []
  const skip = new Set<number>()

  // ── Leistungsteil und andere vorab festgelegte Einheiten ──
  const groups = placeGroups(board)
  const rigid: { join: PlaceJoin; fis: number[] }[] = []
  for (const j of o.join ?? []) { const fis = j.groups.flatMap(g => groups.get(g) ?? []).map(at).filter(i => i >= 0); if (fis.length) { rigid.push({ join: j, fis }); fis.forEach(i => skip.add(i)) } }
  const roles = analyse(board, skip)
  const cur = netCurrents(board)
  const netW = board.nets.map((n, i) => i === 0 || roles.gnd[i] ? 0 : (roles.rail[i] ? 0.6 : /USB_?D|D[+-]$/i.test(n) ? 3 : /CAN_?[HL]$|485_?[AB]$/i.test(n) ? 5 : 1) + Math.min(4, 0.8 * (cur.get(i)?.current ?? 0)))
  // Einspeisung: der Weg vom Versorgungsstecker zum ersten Teil soll kurz sein (Verpolschutz, Wandler, Treiber gleich dahinter)
  for (const p of roles.parts.values()) { const f = board.footprints[p.fi], n = [...new Set(f.pads.map(q => q.net))].filter(x => x > 0); if (p.kind === 'conn' && f.pads.length <= 4 && n.length === 2 && n.some(x => roles.gnd[x])) for (const x of n) if (netW[x] && (roles.rail[x] || (cur.get(x)?.current ?? 0) > 0.3)) netW[x] = Math.max(netW[x], 5) }
  // dahinter geht es weiter zum Wandler: Netz zwischen Verpolschutz bzw. Sicherung und Schaltregler
  for (const p of roles.parts.values()) if (p.kind === 'fet' || /^F\d/.test(p.ref)) for (const x of new Set(board.footprints[p.fi].pads.map(q => q.net))) if (roles.rail[x] && netW[x] < 2.5 && board.footprints.some(f => /^L\d/.test(f.ref) && f.pads.some(q => q.net > 0 && board.footprints.some(u => /^U\d/.test(u.ref) && u.pads.length <= 8 && u.pads.some(z => z.net === q.net) && u.pads.some(z => z.net === x))))) netW[x] = 2.5
  // Motoranschlüsse stehen weit auseinander an den Ecken: ihre Leitungen zählen mehr, damit der Treiber zu ihnen rückt und nicht zur Mitte
  for (const fi of o.arms ?? []) for (const n of new Set(board.footprints[fi].pads.map(p => p.net))) if (netW[n] && !roles.rail[n]) netW[n] *= 2
  const fixed = new Set((o.fixed ?? []).map(at).filter(i => i >= 0))
  for (const fi of fixed) { const p = roles.parts.get(fi); if (p) { p.owner = undefined; delete p.pin } }
  const makeUnit = (id: string, parts: Placed[], extra: Partial<Unit>, reserve: Box[] = [], front?: Side): Unit => {
    const g = [0, 1, 2, 3].map((k): UnitG => {
      const ps = parts.map(p => turn(p, k)), rects: Box[] = [], mask: number[] = [], wings: Box[] = [], bodies: Box[] = [], pads: UnitG['pads'] = []
      for (const p of ps) {
        const q = geo(p.fi)[p.d], f = board.footprints[p.fi], info = roles.parts.get(p.fi)
        rects.push(...q.rects.map(r => shiftBox(r, p.x, p.y))); mask.push(...q.rects.map(() => q.mask)); wings.push(...q.wings.map(r => shiftBox(r, p.x, p.y)))
        if (info?.kind === 'rf' || (f.pads.length >= 8 && info?.kind !== 'conn') || (info?.kind === 'conn' && f.pads.some(z => z.type === 'thru'))) bodies.push(shiftBox(q.body, p.x, p.y))
        for (const z of q.pads) if (netW[z.net] > 0 && !pads.some(e => e.net === z.net && Math.hypot(e.x - z.x - p.x, e.y - z.y - p.y) < 1.2)) pads.push({ net: z.net, x: p.x + z.x, y: p.y + z.y })
      }
      for (const r of reserve) { const b = boxTurn(r, k); rects.push(b); mask.push(3); bodies.push(b) }
      // seitlich Platz für den Masse-Rückweg neben den Klemmen
      if (reserve.length) { const h = unite(ps.map(p => shiftBox(geo(p.fi)[p.d].u, p.x, p.y))), side = extra.edge && (k % 2 === 0) === /top|bottom/.test(front ?? extra.edge.front); rects.push(side ? [h[0] - 2, h[1], h[2] + 2, h[3]] : [h[0], h[1] - 2, h[2], h[3] + 2]); mask.push(3) }
      return { rects, mask, wings, u: unite(rects), pads, bodies }
    })
    return { id, g, exits: 0, ...extra, ...(front && extra.edge ? { edge: { ...extra.edge, front } } : {}) }
  }
  // Kleinteile an einem feststehenden Teil: nur dort, wo Platine ist und kein anderes festes Teil liegt
  const held = new Map<number, Held>(), firm = [...fixed].filter(fi => roles.parts.has(fi))
  const square = (f: Footprint) => { const r = ((f.rot % 360) + 360) % 360; return Math.abs(r - Math.round(r / 90) * 90) < 0.01 ? Math.round(r / 90) % 4 : -1 }
  for (const fi of firm) {
    const f = board.footprints[fi], q = square(f)
    if (q < 0) cache.set(fi, exactGeo(f))
    const others = firm.filter(i => i !== fi).map(i => ({ m: maskOf(board.footprints[i]), r: partBoxes(board.footprints[i]) }))
    const onBoard = (r: Box, d: Rot) => shiftBox(boxTurn(r, q < 0 ? 0 : (q - d + 4) % 4), f.at.x, f.at.y)
    held.set(fi, { skew: q < 0, far: (r, d) => { const b = onBoard(r, d); return Math.hypot((b[0] + b[2] - bb.minX - bb.maxX) / 2, (b[1] + b[3] - bb.minY - bb.maxY) / 2) }, room: (r, d) => { const b = onBoard(r, d); return boxInOutline([b[0] - 0.3, b[1] - 0.3, b[2] + 0.3, b[3] + 0.3], bare) && !others.some(o => [...o.r.rects, ...o.r.wings].some(z => Math.min(z[2], b[2]) - Math.max(z[0], b[0]) > -0.1 && Math.min(z[3], b[3]) - Math.max(z[1], b[1]) > -0.1)) } })
  }
  const baseCells = buildCells(board, roles, geo, held), single = inRows(baseCells, false).length, rowed = single < baseCells.length, stacked = rowed && inRows(baseCells, true).length < single
  const hasRf = [...roles.parts.values()].some(p => p.kind === 'rf')
  const connSides: Side[] = hasRf ? ['left', 'right', 'bottom'] : ['left', 'right', 'bottom', 'top']

  /** Einheiten bilden; rows: gleiche Kanäle (Klemme oder Baustein samt Kleinteilen) in einer Reihe */
  // inner: Taster, LEDs und stehende Stiftleisten dürfen nach innen (nur wenn es an der Kante nicht passt)
  const prepare = (rows: number, inner = false) => {
  items = []
  const onNets = new Map<number, Set<Item>>()
  for (const { join, fis } of rigid) {
    const o0 = board.footprints[fis[0]].at
    const parts = fis.map((fi): Placed => { const f = board.footprints[fi]; return { fi, d: ((Math.round(f.rot / 90) % 4 + 4) % 4) as Rot, x: f.at.x - o0.x, y: f.at.y - o0.y } })
    const jf = fis.find(i => isConnector(board.footprints[i])), front = jf === undefined ? 'bottom' : mouthOf(board.footprints[jf]) ?? 'bottom'
    const hull = unite(parts.flatMap(p => geo(p.fi)[p.d].rects.map(r => shiftBox(r, p.x, p.y))))
    const res = (join.reserve ?? []).map((r): Box => [Math.max(hull[0], r[0] - o0.x), Math.max(hull[1], r[1] - o0.y), Math.min(hull[2], r[2] - o0.x), Math.min(hull[3], r[3] - o0.y)]).filter(r => r[2] > r[0] && r[3] > r[1])
    items.push({ unit: makeUnit(join.groups[0], parts, { edge: { front, sides: join.side ? [join.side] : connSides, inset: 0 }, noisy: true }, res), parts, refs: fis.map(i => board.footprints[i].ref) })
  }

  // ── Einheiten aus den Mikro-Anordnungen ──
  const cells = rows ? inRows(baseCells, rows === 2, rows === 3) : baseCells, rowCells: typeof cells = []
  /**
   * Platine mit Armen: An der Kante läuft der Akkustrom zu den Armen. Stecker mit Kabel rücken so weit ein, dass vor ihren Pads ein
   * Streifen von ARM_STRIP bleibt; eine USB-Buchse bleibt vorn, ihr Stecker braucht den Platz.
   */
  const strip = (c: (typeof cells)[number], front: Side): number => {
    const f = board.footprints[c.root], p0 = c.parts.find(p => p.fi === c.root)!
    if (!o.arms?.length || /USB/i.test(f.lib + (f.props.FootprintId ?? ''))) return 0
    // alle Pads, auch die Haltelaschen ohne Netz, in der Lage, in der die Einheit gebaut ist; Bezug ist ihre Vorderkante
    const u = unite(c.parts.flatMap(p => geo(p.fi)[p.d].rects.map(r => shiftBox(r, p.x, p.y))))
    const d = f.pads.filter(p => p.type !== 'np_thru').flatMap(p => padOutline(p)).map(q => { const r = rotate({ x: q.x - f.at.x, y: q.y - f.at.y }, p0.d * 90 - f.rot), x = r.x + p0.x, y = r.y + p0.y; return front === 'left' ? x - u[0] : front === 'right' ? u[2] - x : front === 'top' ? y - u[1] : u[3] - y })
    return Math.max(0, ARM_STRIP - Math.min(...d))
  }
  /**
   * Freier Streifen hinter dem Stecker: für die Klemmenbelegung einer Schraubklemme, damit sie auf der bestückten Seite lesbar ist (Schrift
   * 1 mm und Abstände); hinter dem Schutzbaustein einer USB-Buchse, damit D+ und D− nebeneinander herauskommen und abbiegen
   * können. Führt das Paar unmittelbar zum Funkmodul, liegt dessen Padreihe gegenüber und der Streifen kostet nur Platz.
   */
  const labelStrip = (c: (typeof cells)[number]): Box[] => {
    const usb = /USB/i.test(board.footprints[c.root].lib + (board.footprints[c.root].props.FootprintId ?? '')) && geo(c.root)[c.parts[0].d].mouth === 'bottom'
    const esd = usb ? c.parts.find(p => p.fi !== c.root && roles.parts.get(p.fi)?.guard && board.footprints[p.fi].pads.length >= 5) : undefined
    const direct = !!esd && [...roles.parts.values()].some(p => p.kind === 'rf' && board.footprints[p.fi].pads.some(q => q.net > 0 && /USB_?D/i.test(board.nets[q.net]) && board.footprints[esd.fi].pads.some(z => z.net === q.net)))
    if (esd && !direct) { const e = shiftBox(geo(esd.fi)[esd.d].u, esd.x, esd.y); return [[e[0], e[1] - PAIR_STRIP, e[2], e[1]]] }
    // Stiftleiste: die Namen stehen gedreht hinter jedem Stift
    const own = board.footprints[c.root], header = !o.arms?.length && roles.parts.get(c.root)?.kind === 'conn' && /PinHeader|PinSocket/i.test(own.lib + (own.props.FootprintId ?? '')) && own.pads.length >= 3 && own.pads.length <= 8
    if (header && !geo(c.root)[c.parts[0].d].mouth) { const g = shiftBox(geo(c.root)[c.parts[0].d].u, c.parts[0].x, c.parts[0].y); return [[g[0], g[1] - HEADER_STRIP, g[2], g[1]]] }
    if (o.arms?.length || !/TerminalBlock/i.test(board.footprints[c.root].lib + (board.footprints[c.root].props.FootprintId ?? ''))) return []
    const g = geo(c.root)[c.parts[0].d], m = g.mouth ?? 'bottom', b = shiftBox(g.u, c.parts[0].x, c.parts[0].y)
    return [m === 'bottom' ? [b[0], b[1] - LABEL_STRIP, b[2], b[1]] : m === 'top' ? [b[0], b[3], b[2], b[3] + LABEL_STRIP] : m === 'left' ? [b[2], b[1], b[2] + 3 * LABEL_STRIP, b[3]] : [b[0] - 3 * LABEL_STRIP, b[1], b[0], b[3]]]
  }
  // Antenne: normalerweise oben. Stehen dort die Löcher so eng, dass eines im Antennenfeld läge, gilt eine andere Kante, an der es frei bleibt
  const antennaSides = (fi: number): Side[] => {
    if (fit || o.holesFree || o.holePitch || !plain) return ['top']   // Löcher weichen selbst aus, oder der Rahmen gibt die Lage vor
    const taken = [...roles.parts.values()].filter(p => p.kind === 'hole').flatMap(p => { const h = board.footprints[p.fi]; return partBoxes(h).rects }), in0: Box = [bb.minX, bb.minY, bb.maxX, bb.maxY]
    const free = (['top', 'left', 'right', 'bottom'] as Side[]).filter(side => {
      const g = geo(fi).find(q => q.mouth === side); if (!g) return false
      const vert = side === 'left' || side === 'right', x0 = side === 'right' ? in0[2] - g.u[2] : in0[0] - g.u[0], y0 = side === 'bottom' ? in0[3] - g.u[3] : in0[1] - g.u[1], room = vert ? in0[3] - in0[1] - (g.u[3] - g.u[1]) : in0[2] - in0[0] - (g.u[2] - g.u[0])
      for (let d = 0; d <= room; d += 0.25) if (![...g.rects, ...g.wings].some(r => { const q = shiftBox(r, x0 + (vert ? 0 : d), y0 + (vert ? d : 0)); return taken.some(t => Math.min(q[2], t[2]) - Math.max(q[0], t[0]) > -0.1 && Math.min(q[3], t[3]) - Math.max(q[1], t[1]) > -0.1) })) return true
      return false
    })
    return !free.length || free.includes('top') ? ['top'] : free
  }
  const pinName = (fi: number, re: RegExp) => board.footprints[fi].pads.some(p => re.test(p.pin ?? ''))
  for (const c of cells) {
    const p = roles.parts.get(c.root)!, f = board.footprints[c.root], id = p.group
    if (fixed.has(c.root)) {
      const q = square(f)
      items.push({ unit: makeUnit(id, c.parts, { fixed: { x: f.at.x, y: f.at.y, k: (q < 0 ? 0 : (q - c.parts[0].d + 4) % 4) as Rot } }), parts: c.parts, refs: c.parts.map(q => board.footprints[q.fi].ref) })
      continue
    }
    if ((p.kind === 'button' && f.pads.length <= 6 && !/Rotary/i.test(f.lib + f.props.FootprintId)) || p.kind === 'led') { if (!inner) { rowCells.push(c); continue } }
    const want = o.edges?.[f.ref], extra: Partial<Unit> = {}
    if (o.arms?.includes(c.root)) { extra.arm = true; if (!plain) { items.push({ unit: makeUnit(id, c.parts, extra), parts: c.parts, refs: c.parts.map(q => board.footprints[q.fi].ref) }); continue } }
    if (p.kind === 'rf') Object.assign(extra, { edge: { front: 'top', sides: antennaSides(c.root), inset: 0 }, radio: true })
    else if (p.kind === 'conn') {
      const m = geo(c.root)[c.parts[0].d].mouth
      const u = geo(c.root)[0].u, long = Math.max(u[2] - u[0], u[3] - u[1])
      if (!inner || m || want || !/Header|Socket|:[12]X\d/i.test(f.lib + (f.props.FootprintId ?? '')) || long > 0.5 * Math.max(W0, H0)) extra.edge = { front: m ?? 'bottom', sides: want ? [want] : connSides, inset: Math.max(m ? 0 : 0.5, strip(c, m ?? 'bottom')) }
    }
    if (c.parts.some(q => /^U\d/.test(board.footprints[q.fi].ref) && /SOT-223|SOT-89|TO-252|TO-263/i.test(board.footprints[q.fi].lib + (board.footprints[q.fi].props.FootprintId ?? '')))) extra.warm = true
    if (c.parts.some(q => pinName(q.fi, /^(SW|LX|PH)$/i)) && c.parts.some(q => /^L\d/i.test(board.footprints[q.fi].ref))) extra.noisy = true
    if (/^(signal|preamp|sma|vsense)$/.test(p.block) || c.parts.some(q => /^(signal|preamp)$/.test(roles.parts.get(q.fi)?.block ?? ''))) extra.quiet = true
    items.push({ unit: makeUnit(id, c.parts, extra, labelStrip(c)), parts: c.parts, refs: c.parts.map(q => board.footprints[q.fi].ref) })
  }
  // ── Bedienreihe: Taster und LEDs nebeneinander, Vorderkanten bündig, gleicher Mittenabstand ──
  if (rowCells.length) {
    const rank = (c: typeof cells[number]) => { const f = board.footprints[c.root], v = f.value.toUpperCase(); return roles.parts.get(c.root)!.kind === 'led' ? 1000 : /RES|RST/.test(v) ? 0 : /BOOT|PROG/.test(v) ? 1 : 10 }
    const num = (c: typeof cells[number]) => Number(/\d+/.exec(board.footprints[c.root].ref)?.[0] ?? 0)
    const sorted = [...rowCells].sort((a, b) => rank(a) - rank(b) || num(a) - num(b))
    // Neben einem Bedientaster (Wert „Taster START") bleibt eine Zeile für seinen Aufdruck: Hinter ihm sitzen Widerstand und Kondensator
    const named = (c?: typeof cells[number]) => !!c && /^Taster \S/.test(board.footprints[c.root].value), after = (l: typeof cells, i: number) => named(l[i]) || named(l[i + 1]) ? KEY_GAP : 0.8
    const uOf = (c: typeof cells[number]) => unite(c.parts.flatMap(p => geo(p.fi)[p.d].rects.map(r => shiftBox(r, p.x, p.y))))
    const rows: (typeof cells)[] = [], len = (l: typeof cells) => l.reduce((s, c, i) => { const u = uOf(c); return s + u[2] - u[0] + (i < l.length - 1 ? after(l, i) : 0) }, 0)
    const btn = sorted.filter(c => rank(c) < 1000), led = sorted.filter(c => rank(c) >= 1000)
    if (btn.length && led.length && len(sorted) <= ROW_MAX) rows.push(sorted); else rows.push(...[btn, led].filter(l => l.length))
    for (const row of rows) {
      const parts: Placed[] = []
      let x = 0
      const same = new Map<string, number>(); for (const c of row) { const l = board.footprints[c.root].lib, u = uOf(c); same.set(l, Math.max(same.get(l) ?? 0, u[2] - u[0])) }
      for (const [i, c] of row.entries()) {
        const u = uOf(c), w = same.get(board.footprints[c.root].lib)!, bottom = Math.max(...geo(c.root)[c.parts[0].d].rects.map(r => r[3] + c.parts[0].y))
        const dx = x + (w - (u[2] - u[0])) / 2 - u[0]
        parts.push(...c.parts.map(p => ({ ...p, x: r3(p.x + dx), y: r3(p.y - bottom) })))
        x += w + after(row, i)
      }
      const want = row.map(c => o.edges?.[board.footprints[c.root].ref]).find(Boolean)
      items.push({ unit: makeUnit(roles.parts.get(row[0].root)!.group, parts, { edge: { front: 'bottom', sides: want ? [want] : connSides, inset: Math.max(0.6, margin > 1.5 ? margin : 0) } }), parts, refs: parts.map(p => board.footprints[p.fi].ref) })
    }
  }
  // ── Befestigungslöcher ──
  const holes = [...roles.parts.values()].filter(p => p.kind === 'hole').map(p => p.fi)
  const frame = fit && o.holePitch && holes.length === 4 ? o.holePitch / 2 : 0
  if (frame) { const parts = holes.map((fi, k): Placed => ({ fi, d: 0, x: k % 2 ? frame : -frame, y: k >= 2 ? frame : -frame })); items.push({ unit: makeUnit('Lochbild', parts, {}), parts, refs: parts.map(p => board.footprints[p.fi].ref) }) }
  else for (const fi of holes) { const f = board.footprints[fi]; items.push({ unit: makeUnit(f.ref, [{ fi, d: 0, x: 0, y: 0 }], { fixed: { x: f.at.x, y: f.at.y, k: 0 }, hole: !!o.holePitch }), parts: [{ fi, d: 0, x: 0, y: 0 }], refs: [f.ref], hole: true }) }
  // Bereiche, in denen keine Bauteile liegen dürfen (ohne die, die zu einem Bauteil gehören)
  if (!fit) for (const k of board.pourCutouts ?? []) {
    if (k.part || !isBanned(k, 'part')) continue
    const xs = k.poly.map(p => p.x), ys = k.poly.map(p => p.y), r: Box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], g: UnitG = { rects: [r], mask: [3], wings: [], u: r, pads: [], bodies: [] }
    items.push({ unit: { id: 'Sperrbereich', g: [g, g, g, g], exits: 0, fixed: { x: 0, y: 0, k: 0 } }, parts: [], refs: [] })
  }
  for (const it of items) for (const n of new Set(it.unit.g[0].pads.map(p => p.net))) (onNets.get(n) ?? onNets.set(n, new Set()).get(n)!).add(it)
  // Breite der Gasse: Zahl der abgehenden Netze, Netze mit viel Strom zählen nach ihrer Bahnbreite
  const cu = board.copperThickness[board.copperLayers[0]] ?? 0.035
  for (const it of items) it.unit.exits = [...new Set(it.unit.g[0].pads.map(p => p.net))].filter(n => onNets.get(n)!.size > 1).reduce((s, n) => { const a = cur.get(n)?.current ?? 0; return s + (a > 0 ? Math.max(1, Math.min(6, 2.5 * ipc2221Width(a, cu))) : 1) }, 0)

  units = items.map(i => i.unit)
  }

  // ── Größe und Varianten ──
  prepare(0)
  if (!items.length) return []
  // Platzbedarf der stärker belegten Seite
  const areaOn = (bit: number) => units.reduce((s, u) => s + u.g[0].rects.reduce((a, r, i) => a + (u.g[0].mask[i] & bit ? (r[2] - r[0] + gap) * (r[3] - r[1] + gap) : 0), 0), 0)
  const need = Math.max(areaOn(1), areaOn(2))
  const holeAt = (w: number, h: number) => {
    const hs = items.filter(i => i.hole)
    // vier Löcher in vier Ecken der alten Platine behalten ihre Ecke
    const q = (i: Item) => { const p = board.footprints[i.parts[0].fi].at; return (p.y > (bb.minY + bb.maxY) / 2 ? 2 : 0) + (p.x > (bb.minX + bb.maxX) / 2 ? 1 : 0) }
    if (hs.length === 4 && new Set(hs.map(q)).size === 4) hs.sort((a, b) => q(a) - q(b))
    // Im Freiraum der Antenne soll kein Metall sitzen: Bleibt neben ihm kein Platz für die oberen Löcher, rücken beide darunter
    const zones = items.filter(i => i.unit.radio).map(i => i.unit.g[0]).filter(g => g.wings.length).map(g => ({ w: Math.max(...g.wings.map(x => x[2])) - Math.min(...g.wings.map(x => x[0])), d: Math.max(...g.wings.map(x => x[3])) - g.u[1] }))
    hs.forEach((it, k) => {
      const u = it.unit.g[0].u, a = Math.max(u[2], -u[0]) + 0.5, b = Math.max(u[3], -u[1]) + 0.5, two = hs.length === 2 ? [0, 3] : [0, 1, 2, 3]
      const low = zones.find(z => w < z.w + 4 * a + 1)?.d ?? 0
      const c = two[k % two.length], n = Math.floor(k / 4), dx = n * (w - 2 * a) / (Math.ceil(hs.length / 4) || 1)
      it.unit.fixed = { x: r3(c % 2 ? w - a - dx : a + dx), y: r3(c >= 2 ? h - b : b + low), k: 0 }
    })
  }
  // große Platinen: ein Schritt kostet dort mehr (Einheiten × Netze), deshalb ist die Gesamtarbeit gedeckelt – feste
  // Schrittzahl statt Uhr, damit dieselbe Platine immer dieselbe Anordnung gibt
  const steps = Math.round(Math.min(4000 + 550 * units.length, 1.1e6 / Math.max(1, units.length)))
  let used = 0
  let known = o.known ?? 0   // Flächenfaktor, mit dem die letzte Variante aufging
  const seed0 = seedOf(o.seed) % 100000
  const run = (area: Area, seed: number, st: number, start?: State[], loose = 0, g = gap, m = margin) => { const r = floorplan(units, area, { gap: g, margin: m, loose, steps: st, seed, netW, stop, start, even: fit ? 0.5 : 0 }); used += r.work; return r }
  /** Geht die Anordnung nicht auf, liegt wenigstens nichts neben der Platine */
  const inboard = (area: Area, r: ReturnType<typeof run>, seed: number) => { if (!r.bad) return r; const q = floorplan(units, area, { gap: 0.15, margin: Math.min(margin, 0.3), steps: 0, seed, netW, start: r.st, inside: true }); used += q.work; return q }
  const out: LayoutResult[] = [], n = Math.max(1, o.variants ?? 1)
  const aspects = o.aspect ? [o.aspect] : hasRf ? [1.35, 1.1, 1.6, 0.85] : [1.4, 1.15, 1.7, 1]
  const late = () => stop() || (o.work !== undefined && used > o.work)
  for (let v = o.from ?? 0; v < n; v++) {
    if (v && late()) break
    // gibt es gleiche Kanäle, kommen zuerst die Varianten mit einer Reihe dran (mit dem Treiber gleich hinter seinem Relais
    // bzw. seiner Klemme, wenn es ihn gibt), dazwischen eine ohne
    const rows = !rowed ? 0 : stacked ? [1, 2, 0, 3][v % 4] : [1, 0, 3, 0][v % 4]
    if (rowed || v) prepare(rows)
    o.onProgress?.(`Anordnung: Variante ${v + 1} von ${n}`)
    const seed = seed0 + v * 101 + 1
    if (!fit) {
      if (o.holesFree && !o.holePitch) { holeAt(W0, H0); for (const i of items) if (i.hole) { i.unit.fixed!.x += bb.minX; i.unit.fixed!.y += bb.minY } }
      const area: Area = { x0: bb.minX, y0: bb.minY, x1: bb.maxX, y1: bb.maxY, ...(plain ? {} : { loops: bare }) }
      const room = Math.abs(polyArea(board.outline[0] ?? [])) / need, loose = Math.max(0, Math.min(1.2, (room - 1.9) / 2))
      let r = run(area, seed, steps * 6, undefined, loose)
      // gibt es schon eine saubere Anordnung, lohnt das lange Nachbessern dieser hier nicht
      const done = () => late() || out.some(x => x.clean)
      if (r.bad > 0 && loose) { const q = run(area, seed, steps * 6); if (q.bad < r.bad) r = q }
      // passt es nicht: enger zusammen und näher an die Kante (0,2 mm Hofabstand reicht zum Bestücken, Richtwert)
      const tight: [number, number][] = [[gap, margin], [Math.min(gap, 0.4), Math.min(margin, 0.5)], [0.15, Math.min(margin, 0.3)]]
      for (let k = 1; k < 4 && r.bad > 0 && !(k > 1 && done()); k++) { const q = run(area, seed + 13 * k, steps * 6, undefined, 0, ...tight[k - 1]); if (q.bad < r.bad) r = q }
      if (r.bad > 0 && !done()) {
        prepare(rows, true)
        let q = run(area, seed + 71, steps * 6, undefined, 0, ...tight[1])
        if (q.bad > 0 && !late()) { const q2 = run(area, seed + 72, steps * 6, undefined, 0, ...tight[2]); if (q2.bad < q.bad) q = q2 }
        if (q.bad < r.bad) r = q; else prepare(rows)
        // letzter Versuch vom besten Stand aus, länger
        if (r.bad > 0 && !late()) { const q3 = run(area, seed + 73, steps * 10, r.st, 0, ...tight[2]); if (q3.bad < r.bad) r = q3 }
      }
      r = inboard(area, r, seed)
      out.push(finish(r.st, W0, H0, r, W0 / H0, seed))
      continue
    }
    const a = aspects[v % aspects.length]
    const dims = (s: number): [number, number] => {
      const A = need * s
      let w = o.width ?? Math.sqrt(A * a), h = o.height ?? Math.sqrt(A / a)
      if (o.width && !o.height) h = A / o.width
      if (o.height && !o.width) w = A / o.height
      // das Lochbild muss samt Schraubenköpfen auf die Platine passen
      if (o.holePitch) { const m = o.holePitch + 7.5; if (!o.width) w = Math.max(w, m); if (!o.height) h = Math.max(h, m) }
      return [Math.ceil(w * 2) / 2, Math.ceil(h * 2) / 2]
    }
    let s = known || 1.5, lo = 0, hi = Infinity, good: { st: State[]; w: number; h: number } | null = null
    for (let k = 0; k < 12 && !stop(); k++) {
      const [w, h] = dims(s); holeAt(w, h)
      let r = run({ x0: 0, y0: 0, x1: w, y1: h }, seed + k, steps)
      if (r.bad > 0) { const q = run({ x0: 0, y0: 0, x1: w, y1: h }, seed + k, steps, r.st); if (q.bad < r.bad) r = q }
      if (r.bad === 0) { hi = s; good = { st: r.st, w, h } } else lo = s
      if (hi < Infinity && lo > 0 && hi / lo < 1.06) break
      s = hi === Infinity ? s * 1.18 : lo ? Math.sqrt(lo * hi) : s * 0.88
    }
    if (!good) { const [w, h] = dims(s * 1.3); good = { st: units.map(() => ({ x: w / 2, y: h / 2, k: 0 as Rot })), w, h } }
    else known = hi
    // Breite und Höhe einzeln enger: Eine lange Klemmenreihe bestimmt nur die Breite, über ihr bliebe sonst eine leere Fläche
    let [tw, th] = known ? dims(known) : [good.w, good.h]
    if (known) for (let k = 0, open = [!o.width, !o.height]; k < 5 && (open[0] || open[1]) && !late(); k++) {
      const i = open[k % 2] ? k % 2 : 1 - k % 2, w = i ? tw : Math.ceil(tw * 1.84) / 2, h = i ? Math.ceil(th * 1.84) / 2 : th
      if ((o.holePitch && Math.min(w, h) < o.holePitch + 7.5)) { open[i] = false; continue }
      holeAt(w, h)
      let r = run({ x0: 0, y0: 0, x1: w, y1: h }, seed + 30 + k, steps, good!.st.map((s, j) => units[j].fixed ? s : { ...s, x: Math.min(s.x, w), y: Math.min(s.y, h) }))
      if (r.bad > 0) { const q = run({ x0: 0, y0: 0, x1: w, y1: h }, seed + 40 + k, steps, r.st); if (q.bad < r.bad) r = q }
      if (r.bad === 0) { tw = w; th = h; good = { st: r.st, w, h } } else open[i] = false
    }
    // auf der gefundenen Größe gründlich: neu und vom gefundenen Stand aus, das Bessere gilt
    const [w, h] = known ? [o.width ?? Math.ceil(tw * 2.08) / 2, o.height ?? Math.ceil(th * 2.08) / 2] : [good.w, good.h], area: Area = { x0: 0, y0: 0, x1: w, y1: h }
    holeAt(w, h)
    const c1 = run(area, seed + 50, steps * 5), c2 = run(area, seed + 51, steps * 3, good.st)
    const r = inboard(area, (c1.bad > 0) !== (c2.bad > 0) ? (c1.bad > 0 ? c2 : c1) : c1.cost <= c2.cost ? c1 : c2, seed)
    out.push(finish(r.st, w, h, r, a, seed))
  }
  for (const r of out) { r.known = known || undefined; r.work = used }
  return out.sort(better)

  /** Bauteil in seiner wirklichen, schrägen Lage (nur für feststehende Teile) – für alle vier Drehungen gleich */
  function exactGeo(f: Footprint): PartG[] {
    const g = partBoxes(f), rel = (b: Box) => shiftBox(b, -f.at.x, -f.at.y), rects = [rel(footprintBox(f))]
    const one: PartG = { mask: maskOf(f), rects, wings: g.wings.map(rel), body: rects[0], u: rects[0], pads: f.pads.filter(p => p.net > 0 && p.type !== 'np_thru').map(p => ({ net: p.net, x: p.at.x - f.at.x, y: p.at.y - f.at.y, hw: p.size.x / 2, hh: p.size.y / 2, num: p.num, pin: p.pin ?? '' })) }
    return [one, one, one, one]
  }

  /**
   * Gleiche Einheiten (gleiches Ankerteil, gleiche Kleinteile) nebeneinander als eine Einheit, in der Reihenfolge der
   * Bezeichner und jede genau wie die erste. stack: Gehört zu jedem Kanal ein zweiter Baustein (Optokoppler zum Relais),
   * kommt dessen Einheit gleich dahinter. back: Reihen aus Bausteinen in umgekehrter Reihenfolge (sie können der Klemmenreihe
   * auch um 180° gedreht gegenüberstehen).
   */
  function inRows(list: Cell[], stack: boolean, back = false): Cell[] {
    inRow = 0
    const kind = (i: number) => roles.parts.get(i)!.kind, libOf = (i: number) => { const f = board.footprints[i]; return kind(i) === 'conn' ? f.lib : f.lib + '/' + f.value }
    const sig = (c: Cell) => c.parts.length < 2 || (kind(c.root) !== 'conn' && kind(c.root) !== 'ic') || c.parts.some(p => fixed.has(p.fi)) || c.root === roles.mcu || o.arms?.includes(c.root) ? '' : [board.footprints[c.root].side, libOf(c.root), ...c.parts.filter(p => p.fi !== c.root).map(p => libOf(p.fi)).sort()].join('|')
    const boxOf = (ps: Placed[]) => unite(ps.flatMap(p => geo(p.fi)[p.d].rects.map(r => shiftBox(r, p.x, p.y))))
    const num = (c: Cell) => Number(/\d+/.exec(board.footprints[c.root].ref)?.[0] ?? 0)
    // Kennung eines Teils im Kanal: Bauform, Wert und an welchen Pins des Ankerteils es hängt
    const role = (c: Cell, fi: number) => libOf(fi) + '#' + board.footprints[fi].pads.map(p => p.num + ':' + (p.net > 0 ? board.footprints[c.root].pads.filter(q => q.net === p.net).map(q => q.num).join('+') : '')).sort().join(',')
    const like = (first: Cell, c: Cell): Placed[] => {
      const by = new Map(first.parts.map(p => [role(first, p.fi), p] as const)), ps = c.parts.map(p => { const q = by.get(role(c, p.fi)); return q && { ...q, fi: p.fi } })
      return by.size === first.parts.length && ps.every(Boolean) && new Set(ps.map(p => `${p!.x}/${p!.y}`)).size === ps.length ? ps as Placed[] : c.parts
    }
    const most = fit ? 110 : 0.94 * Math.max(W0, H0), by = new Map<string, Cell[]>(), out: Cell[] = []
    for (const c of list) { const s = sig(c); if (s) (by.get(s) ?? by.set(s, []).get(s)!).push(c); else out.push(c) }
    const groups = [...by.values()].filter(l => l.length > 1 || (out.push(...l), false)).map(l => { const s = [...l].sort((a, b) => num(a) - num(b)); return s.map(c => ({ root: c.root, parts: like(s[0], c) })) })
    /** Reihe setzen; false = zu lang */
    const lay = (chan: Placed[][]): boolean => {
      const bs = chan.map(boxOf), w = bs.reduce((s, b) => s + b[2] - b[0] + 0.6, -0.6)
      if (w > most) return false
      let x = 0
      const parts: Placed[] = []
      chan.forEach((ps, i) => { parts.push(...ps.map(p => ({ ...p, x: r3(p.x + x - bs[i][0]) }))); x += bs[i][2] - bs[i][0] + 0.6 })
      inRow += chan.length
      out.push({ root: chan[0][0].fi, parts })
      return true
    }
    const used = new Set<number>(), netsIn = (c: Cell) => new Set(c.parts.flatMap(p => board.footprints[p.fi].pads.map(q => q.net)).filter(n => n > 0))
    if (stack) groups.forEach((A, ia) => {
      if (used.has(ia) || kind(A[0].root) !== 'conn') return
      for (let ib = 0; ib < groups.length; ib++) {
        const B = groups[ib]
        if (ib === ia || used.has(ib) || B.length !== A.length || kind(B[0].root) !== 'ic') continue
        // Netze, die nur dieser Kanal kennt, verbinden beide Einheiten
        const nA = A.map(netsIn), nB = B.map(netsIn), only = (n: number) => nA.filter(s => s.has(n)).length === 1 && nB.filter(s => s.has(n)).length === 1
        const mate = nA.map(s => nB.findIndex(t => [...s].some(n => t.has(n) && only(n))))
        if (mate.includes(-1) || new Set(mate).size !== mate.length) continue
        const front = geo(A[0].root)[A[0].parts.find(p => p.fi === A[0].root)!.d].mouth ?? 'bottom', back = turnTo(front, 'bottom'), base = A[0].parts.map(p => turn(p, back)), bA = boxOf(base)
        // Drehung des hinteren Teils: schmale Reihe, dann kurze Wege zum vorderen
        const cost = (k: number) => {
          const ps = B[mate[0]].parts.map(p => turn(p, k)), b = boxOf(ps), dx = (bA[0] + bA[2] - b[0] - b[2]) / 2, dy = bA[1] - 0.6 - b[3]
          const at = (l: Placed[], n: number, x: number, y: number) => l.flatMap(p => geo(p.fi)[p.d].pads.filter(q => q.net === n).map(q => ({ x: p.x + q.x + x, y: p.y + q.y + y })))
          let wire = 0
          for (const n of nA[0]) if (nB[mate[0]].has(n) && only(n)) { let m = Infinity; for (const p of at(base, n, 0, 0)) for (const q of at(ps, n, dx, dy)) m = Math.min(m, Math.abs(p.x - q.x) + Math.abs(p.y - q.y)); wire += m }
          return { c: 3 * Math.max(b[2] - b[0], bA[2] - bA[0]) + 0.5 * (b[3] - b[1]) + wire, k, dx, dy }
        }
        const best = [0, 1, 2, 3].map(cost).reduce((a, b) => b.c < a.c - 1e-6 ? b : a)
        if (lay(A.map((c, i) => [...c.parts.map(p => turn(p, back)), ...B[mate[i]].parts.map(p => { const q = turn(p, best.k); return { ...q, x: r3(q.x + best.dx), y: r3(q.y + best.dy) } })]))) { used.add(ia); used.add(ib); break }
      }
    })
    groups.forEach((l, i) => {
      if (used.has(i)) return
      // Klemmen bleiben, wie sie zur Kante stehen; Bausteine stehen quer zur Reihe, wenn sie so schmaler sind
      const flat = l.map(c => c.parts), side = l.map(c => c.parts.map(p => turn(p, 1))), width = (r: Placed[][]) => r.reduce((s, ps) => { const b = boxOf(ps); return s + b[2] - b[0] }, 0)
      const row = kind(l[0].root) === 'ic' && width(side) < width(flat) ? side : flat
      if (!lay(back && kind(l[0].root) === 'ic' ? [...row].reverse() : row)) out.push(...l)
    })
    return out
  }

  function finish(st: State[], w: number, h: number, r: { cost: number; wire: number; cross: number; bad: number }, aspect: number, seed: number): LayoutResult {
    const placed = new Set<number>(), oldKeep = keepAreas(board)
    let b = board
    const groupsOut: PlaceResult['groups'] = []
    items.forEach((it, i) => {
      const s = st[i], u = it.unit.g[s.k].u
      if (it.parts.length) groupsOut.push({ id: it.unit.id, refs: it.refs, x: r3(s.x + u[0]), y: r3(s.y + u[1]), ...(s.side && !it.hole ? { edge: s.side } : {}) })
      for (const p0 of it.parts) {
        placed.add(p0.fi)
        if (fixed.has(p0.fi)) continue
        const p = turn(p0, s.k), f = b.footprints[p.fi]
        const deg = p.d * 90 - f.rot
        if (deg) b = rotateFootprint(b, p.fi, deg)
        const x = r3(s.x + p.x), y = r3(s.y + p.y)
        b = moveFootprint(b, p.fi, { x: x - f.at.x, y: y - f.at.y })
      }
    })
    if (fit) b = setBoardRect({ ...b, bbox: { minX: 0, minY: 0, maxX: w, maxY: h } }, w, h)
    const n360 = (v: number) => { const q = ((v % 360) + 360) % 360; return Math.abs(q - 360) < 1e-9 ? 0 : q }
    b = {
      ...b, footprints: b.footprints.map((f, i) => placed.has(i) ? { ...f, at: { x: r3(f.at.x), y: r3(f.at.y) }, rot: n360(f.rot), pads: f.pads.map(q => ({ ...q, rot: n360(q.rot) })), texts: f.texts.map(t => ({ ...t, rot: n360(t.rot) })) } : f),
      models3d: b.models3d?.map(m => ({ ...m, rot: n360(m.rot) }))
    }
    // Passermarken und Prüfpunkte an ihrer Ecke halten (wie bisher)
    if (fit) b.footprints.forEach((f, i) => {
      if (placed.has(i) || !(isFiducial(f) || isTestPoint(f))) return
      const p = f.at, nx = p.x - bb.minX <= bb.maxX - p.x ? p.x - bb.minX : w - (bb.maxX - p.x), ny = p.y - bb.minY <= bb.maxY - p.y ? p.y - bb.minY : h - (bb.maxY - p.y)
      b = moveFootprint(b, i, { x: r3(nx - p.x), y: r3(ny - p.y) })
    })
    const keep = keepAreas(b), same = (p: Vec2[], q: Vec2[]) => p.length === q.length && p.every((z, k) => Math.abs(z.x - q[k].x) < 2e-3 && Math.abs(z.y - q[k].y) < 2e-3)
    if (keep.length || oldKeep.length) {
      const cut: Cutout[] = [...(b.pourCutouts ?? []).filter(c => !(c.keepout && c.layer === '*' && !c.sketch && [...oldKeep, ...keep].some(k => same(k, c.poly)))), ...keep.map(poly => ({ layer: '*', poly, keepout: true }))]
      b = { ...b, pourCutouts: cut.length ? cut : undefined }
    }
    // was feststeht (Löcher, vom Nutzer gesetzt), wird nicht bemängelt
    const still = new Set(items.filter(i => i.unit.fixed).flatMap(i => i.parts.map(p => p.fi)))
    const outside: string[] = [], boxes = new Map<number, Box[]>(), edge = bareOutline(b)
    for (const i of placed) { const f = b.footprints[i], bx = partBoxes(f).rects; boxes.set(i, bx); if (!still.has(i) && !bx.every(x => boxInOutline(x, edge))) outside.push(f.ref) }
    const touch = (x: Box, y: Box) => x[0] < y[2] && x[2] > y[0] && x[1] < y[3] && x[3] > y[1]
    b.footprints.forEach((f, i) => { if (!placed.has(i) && f.ref && (!boxInOutline(footprintBox(f), edge) || ((isFiducial(f) || isTestPoint(f)) && [...boxes.values()].some(l => l.some(x => touch(footprintBox(f), x)))))) outside.push(f.ref) })
    const over: string[] = []
    if (r.bad > 0) for (const i of placed) for (const j of placed) if (i < j && maskOf(b.footprints[i]) & maskOf(b.footprints[j]) && boxes.get(i)!.some(p => boxes.get(j)!.some(q => Math.min(p[2], q[2]) - Math.max(p[0], q[0]) > 0.02 && Math.min(p[3], q[3]) - Math.max(p[1], q[1]) > 0.02))) over.push(`${b.footprints[i].ref}/${b.footprints[j].ref}`)
    const hole = fit ? emptyRect(b, [...placed].map(i => bodyBox(b.footprints[i])), w * h).share : 0
    return { ...(over.length ? { overlaps: over } : {}), board: b, w, h, groups: groupsOut, outside: [...new Set(outside)], cost: r.cost + 0.08 * w * h + EMPTY * Math.max(0, hole - 0.08) * w * h - 40 * inRow, wire: r.wire, crossings: r.cross, clean: r.bad === 0 && !outside.length, aspect, seed }
  }
}

/** Sperrflächen der Funkmodule: Antennenfeld und die Flügel links und rechts daneben, soweit sie auf der Platine liegen. */
export function keepAreas(b: Board): Vec2[][] {
  const out: Vec2[][] = [], bb = b.bbox
  for (const f of b.footprints) {
    const a = antennaArea(f) ?? picoAntennaArea(f)
    if (a) out.push(a)
    const ax = a?.map(p => p.x) ?? [], ay = a?.map(p => p.y) ?? []
    for (const w0 of partBoxes(f).wings) {
      // bis an das Antennenfeld heran – sonst bliebe dazwischen ein schmaler Kupferstreifen
      const w = w0.slice() as Box, near = (v: number, q: number[]) => q.find(z => Math.abs(z - v) < 1)
      w[0] = near(w[0], ax) ?? w[0]; w[2] = near(w[2], ax) ?? w[2]; w[1] = near(w[1], ay) ?? w[1]; w[3] = near(w[3], ay) ?? w[3]
      const x0 = r3(Math.max(w[0], bb.minX)), y0 = r3(Math.max(w[1], bb.minY)), x1 = r3(Math.min(w[2], bb.maxX)), y1 = r3(Math.min(w[3], bb.maxY))
      if (x1 - x0 > 0.3 && y1 - y0 > 0.3) out.push([{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }])
    }
  }
  return out
}
/** Beste Anordnung ohne Verlegen. */
export const layoutBoard = (board: Board, o: LayoutOptions = {}): LayoutResult | null => layoutVariants(board, o)[0] ?? null
