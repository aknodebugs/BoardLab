// Was das Gehäuse aus der Platine ableitet – rein rechnend, ohne Geometrie-Bibliothek:
// Bauteilkörper als Quader, Befestigungslöcher, Höhen, Öffnungen für Stecker/LEDs/Taster, Schrauben.
// Koordinaten („Gehäuse-Lage"): X = Platinen-x, Y = −Platinen-y, Z nach oben, Z = 0 auf der Platinenoberseite –
// rechtshändig wie STEP und 3MF, gleich der Lage der 3D-Modelle in der Ansicht.
import type { Board, Footprint, Vec2 } from '../model'
import { classify, type PkgInfo, type PkgKind } from '../packages'
import { bodySpan, heightGuessed } from '../partBody'
import { rotate, add, drillPos, polyArea, pointInPoly } from '../geom'
import { CLIP_SCREW, DEFAULT_INSERT, INSERTS, INSERT_EXTRA, SCREWS, SCREW_LENGTHS, TAPPING, WASHERS, insertById, type InsertType } from './tables'
import type { CaseSettings, OpeningOverride } from './types'

export type Thread = 'M2' | 'M2.5' | 'M3'

/** Bauteilkörper als gedrehter Quader in Gehäuse-Lage */
export interface PartBox {
  ref: string; kind: PkgKind; label: string; value: string
  /** Mitte, Drehung (Grad, gegen den Uhrzeigersinn), halbe Länge/Breite */
  c: Vec2; rot: number; hl: number; hw: number
  z0: number; z1: number; side: 'top' | 'bottom'
  /** Bauhöhe nur geschätzt (keine Angabe in Datei, Name, Norm oder 3D-Modell) */
  est?: boolean
}
export interface MountHole {
  key: string; ref?: string; at: Vec2; drill: number
  /** größtes Gewinde, dessen Schraube durch das Loch passt (ISO 273 fein) */
  thread?: Thread
  on: boolean
}
export type OpeningKind = 'side' | 'top' | 'bottom'
export interface Opening {
  key: string; ref: string; kind: OpeningKind
  what: 'usb' | 'jack' | 'rj45' | 'card' | 'connector' | 'terminal' | 'terminal-top' | 'header' | 'switch' | 'led' | 'knob' | 'window'
  label: string; on: boolean; clearance: number
  mode?: 'hole' | 'pipe' | 'pass' | 'cap'
  strain?: boolean
  /** Bauteil sitzt so weit (mm) hinter der Platinenkante, dass die Öffnung nur auf Wunsch entsteht */
  far?: number
  /** Seitenöffnung: Punkt auf der Bauteilachse im Innenraum (dort beginnt der Ausschnitt), Richtung nach außen, Breite (längs der Wand), z-Bereich */
  c: Vec2; n?: Vec2; t?: Vec2; width?: number; z0: number; z1: number
  /** Deckel- und Bodenöffnung: Rechteck (gedreht) oder Kreis (d) */
  hl?: number; hw?: number; rot?: number; d?: number
  /** Oberkante des Bauteils (Lichtleiter/Tastenkappe beginnen darüber) */
  partTop: number
}

export interface Levels {
  T: number
  /** Unterkante außen, Bodenoberseite, Trennung, Deckel innen, Deckel außen */
  z0: number; floorTop: number; split: number; lidInner: number; zTop: number
  topParts: number; bottomParts: number; tallest?: string
}

export interface Screw { thread: Thread; length: number; norm: string; count: number; use: string; ok: boolean; note: string }

export interface Derived {
  boxes: PartBox[]
  holes: MountHole[]
  openings: Opening[]
  levels: Levels
  /** Platinenumriss in Gehäuse-Lage (außen, gegen den Uhrzeigersinn) */
  outline: Vec2[]
  /** Ausschnitte der Platine in Gehäuse-Lage */
  cutouts: Vec2[][]
  /** Einsatz bzw. Kernloch der Platinendome */
  mount: { mode: CaseSettings['mount']; insert?: InsertType; hole: number; depth: number; thread: Thread; domeR: number }
  /** Einsatz der Deckelsäulen */
  lidInsert: InsertType
  hot: { ref: string; c: Vec2; power: number }[]
  /** Achsen, die durch den Deckel ragen (Drehgeber, Poti): Radius und Oberkante */
  shafts: { ref: string; c: Vec2; r: number; z1: number }[]
  /** Unterlegscheibe, wenn der Schraubenkopf für das Loch zu klein ist */
  washer?: { od: number; t: number; norm: string }
  /** Stecker und Regler, die im Gehäuse eingeschlossen sind, mit Grund */
  enclosed: { ref: string; text: string }[]
  warnings: string[]
}

const de = (v: number) => v.toLocaleString('de-DE', { maximumFractionDigits: 1 })
const toFrame = (p: Vec2): Vec2 => ({ x: p.x, y: -p.y })

/** Länge der Schnapphaken (mm): kürzere Federn brechen */
export const SNAP_H = 5
/** Höhenbereich um Trennfuge und Falz, in dem die Wand ganz bleiben muss */
export const lipBand = (L: { split: number; floorTop: number }, lipH: number): [number, number] => [L.split - lipH - 1.1, L.split + 0.9]
/** gebaute Falzhöhe: Die Nut endet spätestens auf der Bodenoberseite */
export const lipHeight = (s: { lid: string; lipH: number }, L: { split: number; floorTop: number }) => Math.min(s.lid === 'snap' ? Math.max(s.lipH, SNAP_H) : s.lipH, L.split - L.floorTop - 0.2)
/** So weit (mm) hinter der Kante bekommt ein Stecker noch eine Öffnung zur Wahl */
const FAR = 8
/** Achse eines Drehgebers: Höhe aus dem Namen („H20mm"), sonst 20 mm wie bei EC11 und PEC11 üblich; Gewindehals M7 */
const SHAFT = { r: 3.5, z1: (lib: string) => { const h = Number(/H(\d{2})MM/i.exec(lib)?.[1]); return h >= 10 && h <= 40 ? h : 20 } }

export function partBox(f: Footprint, pk: PkgInfo, T: number): PartBox {
  const s = bodySpan(f, pk) ?? { cx: pk.cx, cy: pk.cy, l: pk.l, w: pk.w, z0: 0, z1: pk.h }
  const c = add(rotate({ x: s.cx, y: s.cy }, f.rot), f.at)
  const bottom = f.side === 'bottom'
  // z der Bauteilseite → Gehäuse-Lage; durchgesteckte Leisten haben ihren Körper auf der anderen Seite
  let z0 = bottom ? -T - s.z1 : s.z0, z1 = bottom ? -T - s.z0 : s.z1
  const side = bottom ? (z0 >= -0.3 ? 'top' : 'bottom') : z1 <= -T + 0.3 ? 'bottom' : 'top'
  if (side === 'top') z0 = Math.max(0, z0); else z1 = Math.min(-T, z1)
  return { ref: f.ref, kind: pk.kind, label: pk.label, value: f.value, c: toFrame(c), rot: f.rot, hl: s.l / 2, hw: s.w / 2, z0, z1, side }
}
/** Ecken eines Bauteilquaders (Gehäuse-Lage) */
export function boxCorners(b: { c: Vec2; rot: number; hl: number; hw: number }, grow = 0): Vec2[] {
  const a = b.rot * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a), l = b.hl + grow, w = b.hw + grow
  return [[-l, -w], [l, -w], [l, w], [-l, w]].map(([u, v]) => ({ x: b.c.x + u * ca - v * sa, y: b.c.y + u * sa + v * ca }))
}
/** Abstand eines Punkts zum Quader in der Ebene (0 = innen) */
export function distToBox(p: Vec2, b: { c: Vec2; rot: number; hl: number; hw: number }): number {
  const a = -b.rot * Math.PI / 180, dx = p.x - b.c.x, dy = p.y - b.c.y
  const u = Math.abs(dx * Math.cos(a) - dy * Math.sin(a)), v = Math.abs(dx * Math.sin(a) + dy * Math.cos(a))
  return Math.hypot(Math.max(0, u - b.hl), Math.max(0, v - b.hw))
}

function threadFor(drill: number): Thread | undefined {
  if (drill >= SCREWS.M3.fine - 1e-6) return 'M3'
  if (drill >= SCREWS['M2.5'].fine - 1e-6) return 'M2.5'
  if (drill >= SCREWS.M2.fine - 1e-6) return 'M2'
  return undefined
}

/** Befestigungslöcher: Footprints ohne Körper mit Bohrung (MountingHole, H1 …) und runde Ausschnitte im Umriss */
export function mountHoles(board: Board, s: CaseSettings): MountHole[] {
  const out: MountHole[] = []
  for (const f of board.footprints) {
    const isMh = /MOUNT(?:ING)?[-_ ]?HOLE|BEFESTIGUNGSLOCH/i.test(f.lib + ' ' + f.value) || /^(H|MH)\d+$/i.test(f.ref)
      || /(?:^|[:_ -])M[2-4](?:[.,]5)?(?![0-9])[-_ ]?(?:MOUNT|HOLE|BOHR|SCREW)/i.test(f.lib)
    if (!isMh || /SPADE|TERMINAL/i.test(f.lib)) continue
    const pad = f.pads.filter(p => p.drill && p.drill.d >= 1.5 && (p.drill.w ?? p.drill.d) === p.drill.d).sort((a, b) => b.drill!.d - a.drill!.d)[0]
    if (!pad) continue
    const key = f.ref || `H@${f.at.x.toFixed(2)},${f.at.y.toFixed(2)}`
    out.push({ key, ref: f.ref || undefined, at: toFrame(drillPos(pad)), drill: pad.drill!.d, thread: threadFor(pad.drill!.d), on: s.domes[key]?.on !== false })
  }
  // runde Ausschnitte im Platinenumriss (gezeichnete Bohrungen)
  for (const loop of board.outline.slice(1)) {
    if (loop.length < 8) continue
    const cx = loop.reduce((a, p) => a + p.x, 0) / loop.length, cy = loop.reduce((a, p) => a + p.y, 0) / loop.length
    const rs = loop.map(p => Math.hypot(p.x - cx, p.y - cy)), r = rs.reduce((a, v) => a + v, 0) / rs.length
    if (Math.max(...rs) - Math.min(...rs) > 0.08 * r || r < 1 || r > 3.5) continue
    const at = toFrame({ x: cx, y: cy })
    if (out.some(h => Math.hypot(h.at.x - at.x, h.at.y - at.y) < 0.5)) continue
    const key = `O@${cx.toFixed(2)},${cy.toFixed(2)}`
    out.push({ key, at, drill: 2 * r, thread: threadFor(2 * r), on: s.domes[key]?.on !== false })
  }
  return out
}

/** Nächste Kante des Platinenumrisses zu einem Quader: Abstand und Außennormale; mit toward nur Kanten, zu denen diese Richtung zeigt */
function nearestEdge(outline: Vec2[], corners: Vec2[], c: Vec2, toward?: Vec2): { dist: number; n: Vec2; t: Vec2 } {
  let best = { dist: Infinity, n: { x: 0, y: -1 }, t: { x: 1, y: 0 } }
  const ccw = polyArea(outline) > 0
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i], b = outline[(i + 1) % outline.length]
    const dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy)
    if (L < 1e-6) continue
    const t = { x: dx / L, y: dy / L }
    const n = ccw ? { x: t.y, y: -t.x } : { x: -t.y, y: t.x }
    if (toward && toward.x * n.x + toward.y * n.y < 0.7) continue
    // Abstand: kleinster Abstand der Ecken bzw. Mitte zur Kante (Ecken außerhalb zählen negativ)
    const along = (c.x - a.x) * t.x + (c.y - a.y) * t.y
    if (along < -2 || along > L + 2) continue
    let d = Infinity
    for (const p of [...corners, c]) d = Math.min(d, -((p.x - a.x) * n.x + (p.y - a.y) * n.y))
    if (d < best.dist) best = { dist: d, n, t }
  }
  return best
}

/** Richtung des Ausschnitts: An runden und leicht schrägen Kanten zeigt der Stecker nicht genau senkrecht zur Wand. Dann gilt seine
 *  eigene Achse, sonst wird der Ausschnitt breiter als der Stecker und sitzt seitlich versetzt. Ab 30° zählt die Wand. */
function alongPlug(n: Vec2, rot: number): Vec2 {
  const a = rot * Math.PI / 180, c = Math.cos(a), s = Math.sin(a)
  const best = [{ x: c, y: s }, { x: -c, y: -s }, { x: -s, y: c }, { x: s, y: -c }].reduce((m, v) => v.x * n.x + v.y * n.y > m.x * n.x + m.y * n.y ? v : m)
  const k = best.x * n.x + best.y * n.y
  return k > 1 - 1e-9 || k < Math.cos(Math.PI / 6) ? n : best
}

const SIDE_KINDS: Partial<Record<PkgKind, Opening['what']>> = { usb: 'usb', jack: 'jack', rj45: 'rj45', sdcard: 'card', connector: 'connector', xt: 'connector', terminal: 'terminal' }

/** Verbindungen im Inneren (Koax-Mikrobuchse, Platine auf Platine, Federkontakt): Öffnung nur auf Wunsch */
const INTERNAL = new Set(['ufl', 'b2b', 'pogo'])
/** Steckrichtung in Gehäuse-Lage; undefined = nach oben oder unbekannt */
function plugDir(f: Footprint, pk: PkgInfo): Vec2 | undefined {
  // Schiebeschalter mit seitlichem Hebel: Er liegt den Kontakten gegenüber (die Haltelaschen tragen alle dieselbe Nummer)
  if (pk.style === 'slide' && !pk.flat && SIDE_LEVER.test(`${f.lib} ${f.value}`)) {
    const l = f.pads.filter(p => p.num && f.pads.filter(q => q.num === p.num).length === 1); if (l.length < 2) return undefined
    const xs = f.pads.map(p => p.local.x), ys = f.pads.map(p => p.local.y), d = { x: (Math.min(...xs) + Math.max(...xs)) / 2 - l.reduce((s, p) => s + p.local.x, 0) / l.length, y: (Math.min(...ys) + Math.max(...ys)) / 2 - l.reduce((s, p) => s + p.local.y, 0) / l.length }
    return Math.max(Math.abs(d.x), Math.abs(d.y)) < 0.3 ? undefined : toFrame(rotate(Math.abs(d.x) > Math.abs(d.y) ? { x: Math.sign(d.x), y: 0 } : { x: 0, y: Math.sign(d.y) }, f.rot))
  }
  if (pk.open === undefined) return undefined
  const a = pk.open * Math.PI / 180
  return toFrame(rotate({ x: Math.cos(a), y: -Math.sin(a) }, f.rot))
}

/** Schiebeschalter, deren Hebel zur Seite zeigt, ohne dass der Name „liegend“ sagt */
const SIDE_LEVER = /PCM12|M?SK-?12C0?2|MK-?12C0?2/i
/** Taster, der von oben gedrückt wird: Nur er bekommt eine Kappe. Schieber, Codierschalter, Kipphebel und Tastenfelder brauchen ein Fenster. */
const pressed = (pk: PkgInfo) => pk.kind === 'switch' && !pk.flat && (!pk.style || pk.style === 'tact')
/** Was von der Seite bedient, gesteckt oder gesehen wird */
function sideWhat(f: Footprint, pk: PkgInfo): Opening['what'] | undefined {
  if (SIDE_KINDS[pk.kind]) return SIDE_KINDS[pk.kind]
  if ((pk.kind === 'header' || pk.kind === 'socket') && pk.flat) return 'header'
  if (pk.kind === 'switch' && (pk.flat || pk.style === 'slide' && SIDE_LEVER.test(`${f.lib} ${f.value}`))) return 'switch'
  return pk.kind === 'ledTHT' && pk.flat ? 'led' : undefined
}
/**
 * Anfang eines Wandausschnitts auf der Steckerachse. Ragt der Stecker weit über den Rand (SMA-Randbuchse), liegt seine Mitte in
 * oder hinter der Wand: Dann zurück in die Platine, so weit, dass der Ausschnitt über seine ganze Breite innen beginnt.
 */
function startInside(outline: Vec2[], c: Vec2, n: Vec2, need: number): Vec2 {
  const at = (k: number) => ({ x: c.x - n.x * k, y: c.y - n.y * k })
  for (let k = 0; k <= 60; k += 0.25) if ([0, need / 2, need].every(v => { const p = at(k - v); return pointInPoly(p.x, p.y, outline) })) return k ? at(k) : c
  return c
}

function netLabel(board: Board, f: Footprint): string {
  const names = [...new Set(f.pads.map(p => board.nets[p.net] ?? '').filter(n => n && !/^(Net-|unconnected|\$)/i.test(n)).map(n => n.replace(/^\//, '')))]
  return names.slice(0, 3).join('/')
}

export function deriveCase(board: Board, s: CaseSettings, powers: Record<string, number> = {}): Derived {
  const T = board.thickness || 1.6
  const warnings: string[] = []
  const outline = (board.outline[0] ?? []).map(toFrame)
  if (polyArea(outline) < 0) outline.reverse()
  const boxes: PartBox[] = [], shafts: Derived['shafts'] = []
  const pks = new Map<string, PkgInfo>(), caps = new Set<string>()
  for (const f of board.footprints) {
    if (f.dnp || !f.ref) continue
    const pk = classify(f), span = bodySpan(f, pk)
    // flache Teile ohne Körper (Prüfpunkt, Lötkuppe) stören im Gehäuse nicht
    if (!span || pk.kind === 'none' && Math.max(span.z1, -T - span.z0) < 0.5) continue
    pks.set(f.ref, pk)
    const b = partBox(f, pk, T), own = s.heights[f.ref]
    if (own) { if (b.side === 'top') b.z1 = Math.max(b.z0 + 0.1, own); else b.z0 = Math.min(b.z1 - 0.1, -T - own) }
    else if (heightGuessed(f, pk)) b.est = true
    if (pressed(pk)) caps.add(f.ref)
    // Die Bauhöhe eines Drehgebers zählt die Achse mit; der Körper darunter ist etwa 7 mm hoch. Die Achse geht durch den Deckel.
    if (b.side === 'top' && pk.kind === 'pot' && !pk.flat && (pk.style === 'encoder' && s.openings[f.ref]?.on !== false || pk.style === 'knob' && s.openings[f.ref]?.on === true)) {
      shafts.push({ ref: f.ref, c: b.c, r: SHAFT.r, z1: pk.style === 'encoder' ? Math.max(b.z1, SHAFT.z1(f.lib)) : b.z1 })
      b.z1 = Math.min(b.z1, 7)
    }
    boxes.push(b)
  }
  // Höhen
  const top = boxes.filter(b => b.side === 'top'), bot = boxes.filter(b => b.side === 'bottom')
  const tallestB = top.reduce<PartBox | undefined>((m, b) => !m || b.z1 > m.z1 ? b : m, undefined)
  const topParts = tallestB?.z1 ?? 0
  const bottomParts = bot.reduce((m, b) => Math.max(m, -T - b.z0), 0)
  const tht = board.footprints.some(f => !f.dnp && f.side === 'top' && f.pads.some(p => p.type === 'thru'))
  const holes = mountHoles(board, s)

  // Platinenschrauben: Einsatz passend zum kleinsten Loch (oder eingestellt)
  const active = holes.filter(h => h.on && h.thread)
  const order: Thread[] = ['M2', 'M2.5', 'M3']
  const thread: Thread = active.length ? active.map(h => h.thread!).sort((a, b) => order.indexOf(a) - order.indexOf(b))[0] : 'M3'
  let insert = s.insert ? insertById(s.insert) : undefined
  if (insert && order.indexOf(insert.thread) > order.indexOf(thread)) { warnings.push(`Einsatz ${insert.label} ist zu groß für das kleinste Befestigungsloch – ${thread} wird verwendet.`); insert = undefined }
  insert ??= insertById(DEFAULT_INSERT[thread])!
  const mThread = s.mount === 'insert' ? insert.thread : thread
  const sc = SCREWS[mThread]
  // Fällt der Kopf durch das größte Loch, braucht er eine Unterlegscheibe
  const bigHole = Math.max(0, ...active.map(h => h.drill)), washer = s.mount !== 'none' && active.length && (sc.head - bigHole) / 2 < 0.5 ? WASHERS[mThread].find(x => (x.od - bigHole) / 2 >= 0.8) ?? WASHERS[mThread].find(x => (x.od - bigHole) / 2 >= 0.5) : undefined
  const mount = s.mount === 'insert'
    ? { mode: s.mount, insert, hole: insert.hole, depth: insert.length + INSERT_EXTRA.pocket, thread: mThread, domeR: insert.hole / 2 + Math.max(s.domeWall, insert.minWall) }
    : s.mount === 'tapping'
      ? { mode: s.mount, hole: TAPPING.pilot(sc.d), depth: TAPPING.depth(sc.d) + 1, thread: mThread, domeR: TAPPING.pilot(sc.d) / 2 + s.domeWall }
      : { mode: s.mount, hole: 0, depth: 0, thread: mThread, domeR: 0 }
  // ein großes Loch braucht einen breiteren Dom, sonst liegt die Platine nicht auf
  if (mount.domeR) mount.domeR = Math.max(mount.domeR, bigHole / 2 + 0.8)
  const lidInsert = insertById(s.lidInsert) ?? INSERTS.find(i => i.id === DEFAULT_INSERT.M3)!

  // Bodenabstand: Bauteile/Beinchen unten + Luft, und genug Dom für die Bohrung
  const under = Math.max(bottomParts, tht ? s.pinLength : 0)
  const needDome = mount.depth > 0 && active.length ? mount.depth + INSERT_EXTRA.floorBelow - s.floor : 0
  // Hutschiene: Die Schraubenköpfe des Clips liegen innen auf dem Boden
  const hb = Math.max(under + s.airBottom, needDome, 2, s.din.on ? CLIP_SCREW.headH + 0.5 : 0)
  const head = s.mount !== 'none' && active.length ? sc.headH + (washer?.t ?? 0) + 0.5 : 0
  // Tastenkappe und Lichtleiter hängen mit einem Kragen unter dem Deckel: Dafür muss über dem Bauteil Platz sein
  let collar = 0, collarRef = ''
  for (const b of top) {
    const o = s.openings[b.ref] ?? {}, need = o.on === false ? 0 : caps.has(b.ref) && o.mode !== 'pass' ? b.z1 + 1.9 : (b.kind === 'chipLED' || b.kind === 'ledTHT' || b.kind === 'led5050') && o.mode === 'pipe' ? b.z1 + 1.8 : 0
    if (need > collar) { collar = need; collarRef = b.ref }
  }
  const free = Math.max(topParts + s.airTop, head, 2), lidInner = Math.max(free, collar)
  if (collar > free + 0.05) warnings.push(`Der Deckel sitzt ${de(collar - free)} mm höher als eingestellt, damit ${collarRef} eine Kappe oder einen Lichtleiter mit Haltekragen bekommt.`)
  const zTop = lidInner + s.top
  let floorTop = -T - hb
  const split = Math.min(Math.max(s.split, floorTop + 2), lidInner - 1)
  // Deckelsäulen: die Einsatzbohrung reicht ab der Trennung Einsatzlänge + Tasche nach unten – darunter muss der Boden
  // mindestens INSERT_EXTRA.floorBelow stark bleiben. Ohne Platinendome (keine Befestigung bzw. keine Löcher) ist der
  // Boden sonst zu hoch und die Bohrung ginge durch: dann den Boden tiefer legen (Trennung bleibt, Säulen werden länger).
  if (s.lid === 'screw') {
    const lack = (floorTop - s.floor + INSERT_EXTRA.floorBelow) - (split - lidInsert.length - INSERT_EXTRA.pocket)
    if (lack > 0) floorTop -= lack
  }
  // Schnapphaken sind 5 mm lang, die Nut dafür darf den Boden nicht anschneiden
  if (s.lid === 'snap') floorTop = Math.min(floorTop, split - SNAP_H - 0.2)
  const z0 = floorTop - s.floor

  // Öffnungen
  const openings: Opening[] = [], enclosed: Derived['enclosed'] = []
  const ov = (key: string): OpeningOverride => s.openings[key] ?? {}
  for (const f of board.footprints) {
    const pk = pks.get(f.ref)
    if (!pk) continue
    const b = boxes.find(x => x.ref === f.ref)!
    const corners = boxCorners(b)
    const dir = plugDir(f, pk), limit = pk.kind === 'terminal' ? 4 : 2.5
    // in einer Ecke entscheidet die Steckrichtung, zu welcher Wand die Öffnung gehört
    const facing = dir && nearestEdge(outline, corners, b.c, dir), faces = !!facing && facing.dist <= limit
    const edge = faces ? facing! : nearestEdge(outline, corners, b.c)
    const inFar = edge.dist > limit && edge.dist <= FAR && (!dir || !!facing && facing.dist <= FAR), atEdge = edge.dist <= limit
    // steht der Stecker senkrecht, wird von oben gesteckt: dann gehört die Öffnung in den Deckel
    const upright = !dir && !pk.flat && (pk.kind === 'usb' || pk.kind === 'rj45' || pk.kind === 'jack' || pk.kind === 'xt' || pk.kind === 'connector' && !!pk.style && pk.style !== 'box' && !INTERNAL.has(pk.style))
    const what = upright ? undefined : sideWhat(f, pk)
    // zeigt die Steckseite nicht zu dieser Wand, ist die Öffnung nur ein Vorschlag (die Prüfung meldet sie als ausgeschaltet)
    const reach = !INTERNAL.has(pk.style ?? '') && (!dir || faces)
    const label0 = (k: string) => ov(k).label ?? ((pk.kind === 'terminal' ? netLabel(board, f) : '') || f.value || f.ref)
    if (what && (atEdge || inFar && !INTERNAL.has(pk.style ?? ''))) {
      const key = f.ref, far = atEdge ? undefined : Math.round(edge.dist * 10) / 10, c = ov(key).clearance ?? s.openingClearance
      // Breite längs der Wand: Projektion der Ecken auf die Kantenrichtung
      const n = alongPlug(edge.n, b.rot), t = n === edge.n ? edge.t : { x: -n.y, y: n.x }
      const ts = corners.map(p => (p.x - b.c.x) * t.x + (p.y - b.c.y) * t.y)
      const mid = (Math.min(...ts) + Math.max(...ts)) / 2, width = Math.max(...ts) - Math.min(...ts) + 2 * c, cos = Math.max(0.5, n.x * edge.n.x + n.y * edge.n.y)
      openings.push({
        key, ref: f.ref, kind: 'side', what, label: label0(key), on: ov(key).on ?? (atEdge && reach), ...(far !== undefined ? { far } : {}), clearance: c, strain: what === 'terminal' ? ov(key).strain === true : undefined,
        c: startInside(outline, { x: b.c.x + t.x * mid, y: b.c.y + t.y * mid }, n, 1 + width / 2 * Math.sqrt(Math.max(0, 1 - cos * cos)) / cos), n, t, width,
        z0: b.z0 - c, z1: b.z1 + c, partTop: b.z1
      })
      if (what === 'terminal' && b.side === 'top') {
        const k2 = f.ref + ':oben', c2 = ov(k2).clearance ?? s.openingClearance
        openings.push({ key: k2, ref: f.ref, kind: 'top', what: 'terminal-top', label: (ov(k2).label ?? label0(key)), on: ov(k2).on === true, clearance: c2, c: b.c, hl: b.hl + c2, hw: b.hw + c2, rot: b.rot, z0: b.z1 + 0.2, z1: zTop + 1, partTop: b.z1 })
      }
      if (far !== undefined && ov(key).on !== true && !(what === 'terminal' && ov(f.ref + ':oben').on)) enclosed.push({ ref: f.ref, text: `${f.ref} (${pk.label}) sitzt ${de(far)} mm hinter der Platinenkante und ist im Gehäuse eingeschlossen: an den Rand setzen oder die Öffnung ${f.ref} einschalten.` })
      continue
    }
    if (what === 'switch' || what === 'led') {
      enclosed.push({ ref: f.ref, text: what === 'led' ? `${f.ref} (${pk.label}) liegt und leuchtet zur Seite, sitzt aber mitten auf der Platine: Von außen ist sie nicht zu sehen. An den Rand setzen.` : `${f.ref} (${pk.label}) wird von der Seite bedient, sitzt aber mitten auf der Platine: Von außen ist er nicht zu erreichen. An den Rand setzen.` })
      continue
    }
    if (what && !INTERNAL.has(pk.style ?? '') && pk.kind !== 'connector' && what !== 'header') enclosed.push({ ref: f.ref, text: `${f.ref} (${pk.label}) steht mitten auf der Platine und ist im Gehäuse eingeschlossen: Von außen passt kein Stecker und kein Kabel hinein.` })
    const show = pk.style === 'display' || pk.style === 'seg7'
    if (b.side !== 'top') {
      // Leiste oder stehende Buchse unten (Aufsteckplatine): Öffnung im Boden zur Wahl
      if ((pk.kind === 'header' || pk.kind === 'socket') && !pk.flat || upright) {
        const key = f.ref, c = ov(key).clearance ?? s.openingClearance, on = ov(key).on === true
        openings.push({ key, ref: f.ref, kind: 'bottom', what: upright ? 'connector' : 'header', label: label0(key), on, clearance: c, c: b.c, hl: b.hl + c, hw: b.hw + c, rot: b.rot, z0: z0 - 1, z1: b.z0 - 0.2, partTop: b.z0 })
        if (!on) enclosed.push({ ref: f.ref, text: `${f.ref} (${pk.label}) sitzt auf der Unterseite und ist im Gehäuse eingeschlossen. Soll die Platine damit aufgesteckt werden, die Öffnung ${f.ref} im Boden einschalten.` })
      } else if (show) enclosed.push({ ref: f.ref, text: `${f.ref} (${pk.label}) sitzt auf der Unterseite und ist im Gehäuse nicht zu sehen. Auf die Oberseite setzen, dann entsteht ein Fenster im Deckel.` })
      continue
    }
    if (pk.kind === 'pot' && pk.style && pk.style !== 'trim') {
      // Achse von oben: Drehgeber ragen durch den Deckel, Potentiometer nur auf Wunsch, Schieber und liegende gar nicht
      const key = f.ref, c = ov(key).clearance ?? s.openingClearance, on = ov(key).on ?? pk.style === 'encoder', up = shafts.find(x => x.ref === f.ref)
      if (pk.flat || pk.style === 'fader') { enclosed.push({ ref: f.ref, text: `${f.ref} (${pk.label}) ist im Gehäuse eingeschlossen und von außen nicht zu bedienen. Eine passende Öffnung selbst im CAD ergänzen.` }); continue }
      if (up && up.z1 < zTop + 5) enclosed.push({ ref: f.ref, text: `${f.ref} (${pk.label}): Die Achse ${up.z1 > zTop ? `steht nur ${de(up.z1 - zTop)} mm über den Deckel` : 'endet unter der Deckeloberseite'}, ein Drehknopf braucht etwa 5 mm oder mehr. Höhere Bauteile daneben meiden oder eine längere Achse nehmen.` })
      openings.push({ key, ref: f.ref, kind: 'top', what: 'knob', label: label0(key), on, clearance: c, c: b.c, d: 2 * SHAFT.r + 2 * c, z0: b.z1 + 0.2, z1: zTop + 1, partTop: b.z1 })
      if (!on) enclosed.push({ ref: f.ref, text: `${f.ref} (${pk.label}): Die Achse endet im Gehäuse und ist von außen nicht zu drehen. Öffnung ${f.ref} einschalten.` })
      continue
    }
    if ((pk.kind === 'header' || pk.kind === 'socket') && atEdge && !pk.flat || upright) {
      const key = f.ref, c = ov(key).clearance ?? s.openingClearance
      openings.push({ key, ref: f.ref, kind: 'top', what: upright ? 'connector' : 'header', label: label0(key), on: ov(key).on !== false, clearance: c, c: b.c, hl: b.hl + c, hw: b.hw + c, rot: b.rot, z0: b.z1 + 0.2, z1: zTop + 1, partTop: b.z1 })
    } else if (show || pk.kind === 'switch' && !pressed(pk) && pk.style !== 'glass') {
      // Anzeige: Fenster in Körpergröße; Schieber, Codierschalter und Kipphebel: Ausschnitt statt einer Kappe, die nichts bewegt
      const key = f.ref, c = ov(key).clearance ?? s.openingClearance
      openings.push({ key, ref: f.ref, kind: 'top', what: show ? 'window' : 'switch', label: label0(key), on: ov(key).on !== false, clearance: c, c: b.c, hl: b.hl + c, hw: b.hw + c, rot: b.rot, z0: b.z1 + 0.2, z1: zTop + 1, partTop: b.z1 })
    } else if (pressed(pk)) {
      const key = f.ref, c = ov(key).clearance ?? s.openingClearance, mode = ov(key).mode === 'pass' ? 'pass' : 'cap'
      const act = Math.min(7, Math.max(2.5, Math.min(b.hl, b.hw) * 2 * 0.5))
      const shaft = Math.min(10, Math.max(3, Math.min(b.hl, b.hw) * 2 * 0.7))
      openings.push({ key, ref: f.ref, kind: 'top', what: 'switch', label: label0(key), on: ov(key).on !== false, clearance: c, mode, c: b.c, d: mode === 'cap' ? shaft + 0.4 : act + 2 * c, z0: b.z1 + 0.2, z1: zTop + 1, partTop: b.z1 })
    } else if (pk.kind === 'chipLED' || pk.kind === 'ledTHT' || pk.kind === 'led5050') {
      const key = f.ref, c = ov(key).clearance ?? 0.15, mode = ov(key).mode === 'pipe' ? 'pipe' : 'hole'
      const d = pk.kind === 'ledTHT' ? Math.min(b.hl, b.hw) * 2 + 2 * c : mode === 'pipe' ? Math.min(5, Math.max(2, Math.min(b.hl, b.hw) * 2 + 0.6)) + 0.3 : 3
      openings.push({ key, ref: f.ref, kind: 'top', what: 'led', label: label0(key), on: ov(key).on !== false, clearance: c, mode, c: b.c, d, z0: b.z1 + 0.2, z1: zTop + 1, partTop: b.z1 })
    }
  }

  // heiße Bauteile: Leistung aus der Thermik oder Leistungsbauformen
  const hot: Derived['hot'] = []
  for (const b of boxes) {
    const p = powers[b.ref] ?? 0
    const powerKind = b.kind === 'to220' || b.kind === 'dpak' || b.kind === 'relay' || /Netzteil|SOT-?223|Brückengleichrichter|Leistungsmodul/i.test(b.label)
    if (p >= 0.25 || (!Object.keys(powers).length && powerKind)) hot.push({ ref: b.ref, c: b.c, power: p || 1 })
  }
  if (!outline.length) warnings.push('Die Platine hat keinen Umriss.')
  return {
    boxes, holes, openings, outline, cutouts: board.outline.slice(1).filter(l => l.length >= 3).map(l => l.map(toFrame)), mount, lidInsert, hot, shafts, enclosed, ...(washer ? { washer } : {}), warnings,
    levels: { T, z0, floorTop, split, lidInner, zTop, topParts, bottomParts, tallest: tallestB?.ref }
  }
}

/** Längster Normlänge-Vorschlag: höchstens max, mindestens min */
export function pickLength(min: number, max: number): number | undefined {
  const fit = SCREW_LENGTHS.filter(l => l <= max + 1e-6 && l >= min - 1e-6)
  return fit.length ? fit[fit.length - 1] : undefined
}

/** Schraube durch Platine in den Einsatz: Länge = Platine + Einsatz − Luft (0,5 mm), aus den Normlängen */
export function pcbScrew(d: Derived, count: number): Screw | undefined {
  if (d.mount.mode === 'none' || !count) return undefined
  const T = d.levels.T + (d.washer?.t ?? 0), th = d.mount.thread, plate = d.washer ? `Platine und Scheibe` : 'Platine'
  if (d.mount.mode === 'insert') {
    const L = d.mount.insert!.length, want = T + L - 0.5
    const len = pickLength(T + 0.5 * L, want + INSERT_EXTRA.pocket - 0.2)
    return { thread: th, length: len ?? Math.round(want), norm: 'ISO 4762 (Zylinderkopf)', count, use: 'Platine → Einsatz im Dom', ok: !!len, note: len ? `${plate} ${de(T)} mm + Einsatz ${de(L)} mm − 0,5 mm Luft = ${de(want)} mm → Normlänge ${len} mm` : `Keine Normlänge zwischen ${de(T + 0.5 * L)} und ${de(want + INSERT_EXTRA.pocket - 0.2)} mm – kürzen oder anderen Einsatz wählen` }
  }
  const dd = SCREWS[th].d, want = T + TAPPING.depth(dd)
  const len = pickLength(T + 1.5 * dd, want + 0.5)
  return { thread: th, length: len ?? Math.round(want), norm: 'gewindeformend für Kunststoff', count, use: 'Platine → Kernloch im Dom', ok: !!len, note: `${plate} ${de(T)} mm + Einschraubtiefe ≈ 2 × d = ${de(TAPPING.depth(dd))} mm` }
}

export { pointInPoly }
