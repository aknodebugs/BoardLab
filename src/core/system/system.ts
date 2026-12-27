// Verbund: mehrere Platinen als ein Gerät. Die Datei (.boardsys) enthält nur Verweise, freie Lagen und Steckverbindungen; die Platinen
// bleiben eigene Dateien, ihre Änderungen kommen beim nächsten Lesen von selbst mit.
//
// Koordinaten: x nach rechts, y nach unten (wie auf der Platine), z nach oben, in mm. Eine Platine dreht sich um ihre Mitte;
// z ist ihre untere Fläche. Lagen gesteckter Platinen stehen nie in der Datei, sie folgen aus der Steckverbindung.
import type { Board, Footprint, Vec2 } from '../model'
import { isPin } from '../model'
import { emptyBBox, rotate, shapeBBox } from '../geom'
import { sanitizeBench, type BenchState } from '../review/benchState'
import { checkMate, connInfo, isConnector, type MateReport } from '../review/mate'

export const SYSTEM_EXT = 'boardsys'
const VERSION = 1
export interface Pose { x: number; y: number; z: number; /** Grad, gegen den Uhrzeigersinn von oben */ rot: number; /** gewendet: Oberseite nach unten */ flip: boolean }
export interface SysBoard { id: string; path: string; name?: string; pose: Pose }
export interface PlugEnd { board: string; ref: string }
export interface Plug {
  a: PlugEnd; b: PlugEnd
  /** um 180° gedreht aufgesteckt */ turn?: boolean
  /** Abstand der beiden Platinenflächen; fehlt = Richtwert nach Raster */ gap?: number
  /** Stecker sitzt auf der anderen Seite, als er gezeichnet ist (Stiftleiste von unten durchgesteckt) */ through?: 'a' | 'b'
}
/** Kabel zwischen zwei Steckern: Länge in mm, Aderquerschnitt in mm²; 0 = nicht angegeben, dann wird nicht gerechnet */
export interface Cable { a: PlugEnd; b: PlugEnd; mode: 'straight' | 'reverse' | 'custom'; map?: Record<string, string>; len: number; area: number }
export interface System { name: string; boards: SysBoard[]; plugs: Plug[]; cables?: Cable[]; /** Prüfstand des Verbunds: nur was von den Angaben der Platinen abweicht, Netze als „Kennung:/Netz“ (merge.ts) */ bench?: BenchState }

const num = (v: unknown, d = 0) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e5 ? v : d
const str = (v: unknown) => typeof v === 'string' ? v : ''
/** Name als Datei- oder Ordnername: ohne Pfadzeichen, nicht nur Punkte, kein Gerätename von Windows */
export function safeName(name: string, or: string): string {
  const s = name.replace(/[\\/:*?"<>|\x00-\x1f]+/g, '_').trim().slice(0, 60).replace(/[. ]+$/, '')
  return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(s) ? '_' + s : s || or
}
/** Angaben des Prüfstands auf andere Namen der Platinen umschreiben („Name:/Netz“, „Bauteil@Name“) */
export function renameBench(s: BenchState, m: ReadonlyMap<string, string>): BenchState {
  const net = (n: string) => { const i = n.indexOf(':/'), t = i > 0 ? m.get(n.slice(0, i)) : undefined; return t === undefined ? n : t + n.slice(i) }
  const ref = (r: string) => { const i = r.lastIndexOf('@'), t = i > 0 ? m.get(r.slice(i + 1)) : undefined; return t === undefined ? r : r.slice(0, i + 1) + t }
  return { ...s, ...(s.sources ? { sources: Object.fromEntries(Object.entries(s.sources).map(([n, v]) => [net(n), v])) } : {}), ...(s.loads ? { loads: s.loads.map(l => ({ ...l, net: net(l.net), ...(l.ref ? { ref: ref(l.ref) } : {}) })) } : {}) }
}
export const saveSystem = (s: System): string => JSON.stringify({ boardsys: VERSION, ...s }, null, 1)
export function loadSystem(text: string): System {
  let r: Record<string, unknown>
  try { r = JSON.parse(text.replace(/^\ufeff/, '')) as Record<string, unknown> } catch { throw new Error('Die Verbund-Datei ist beschädigt und lässt sich nicht lesen.') }
  if (!r || typeof r !== 'object' || typeof r.boardsys !== 'number') throw new Error('Das ist keine Verbund-Datei von BoardLab.')
  if (r.boardsys > VERSION) throw new Error('Die Verbund-Datei stammt aus einer neueren BoardLab-Version.')
  // Kennungen stecken in Schlüsseln und Namen: Was Trennzeichen oder Pfade enthält, bekommt eine eigene
  const boards: SysBoard[] = [], ids = new Map<string, string>(), list = Array.isArray(r.boards) ? r.boards as Record<string, unknown>[] : [], plain = (s: string) => /^[\p{L}\p{N}_-]{1,40}$/u.test(s), taken = new Set(list.map(x => str(x?.id)).filter(plain))
  for (const x of list) {
    const raw = str(x?.id), path = str(x?.path); if (!raw || !path || ids.has(raw)) continue
    let id = raw, n = 1; if (!plain(raw)) { do id = 'p' + n++; while (taken.has(id)); taken.add(id) }
    const p = (x.pose ?? {}) as Record<string, unknown>; ids.set(raw, id)
    boards.push({ id, path, ...(str(x.name) ? { name: str(x.name) } : {}), pose: { x: num(p.x), y: num(p.y), z: num(p.z), rot: num(p.rot), flip: p.flip === true } })
  }
  const end = (e: unknown): PlugEnd | null => { const o = e as Record<string, unknown> | null, board = str(o?.board), ref = str(o?.ref), id = ids.get(board); return id && ref ? { board: id, ref } : null }
  const plugs: Plug[] = []
  for (const x of Array.isArray(r.plugs) ? r.plugs as Record<string, unknown>[] : []) {
    const a = end(x?.a), b = end(x?.b); if (!a || !b || a.board === b.board) continue
    const gap = num(x.gap, NaN)
    plugs.push({ a, b, ...(x.turn === true ? { turn: true } : {}), ...(gap >= 0 && gap <= 200 ? { gap } : {}), ...(x.through === 'a' || x.through === 'b' ? { through: x.through } : {}) })
  }
  const cables: Cable[] = []
  for (const x of Array.isArray(r.cables) ? r.cables as Record<string, unknown>[] : []) {
    const a = end(x?.a), b = end(x?.b), len = num(x?.len), area = num(x?.area); if (!a || !b || a.board === b.board) continue
    // Je Gegenpin nur eine Ader, die erste gilt. Die übrigen Pins zeigt die Prüfung dann als offen
    const got = new Set<string>(), map = x.map && typeof x.map === 'object' ? Object.fromEntries(Object.entries(x.map as object).filter((e): e is [string, string] => typeof e[1] === 'string' && e[1] !== '' && !got.has(e[1]) && !!got.add(e[1]))) : undefined
    cables.push({ a, b, mode: x.mode === 'reverse' || x.mode === 'custom' ? x.mode : 'straight', ...(map ? { map } : {}), len: Math.max(0, len), area: Math.max(0, area) })
  }
  const saved = sanitizeBench(r.bench), bench = saved && sanitizeBench(renameBench(saved, ids))
  return { name: str(r.name) || 'Verbund', boards, plugs, ...(cables.length ? { cables } : {}), ...(bench ? { bench } : {}) }
}

// ---------- Pfade: neben der Verbund-Datei relativ, sonst voll ----------
/** Windows-Pfad: Laufwerk oder Netzadresse. Nur dort trennt auch \ und zählt Groß- und Kleinschreibung nicht */
const isWin = (p: string) => /^([a-z]:|\\\\)/i.test(p)
const parts = (p: string) => p.replace(/\\/g, '/').split('/')
/** Teile eines vollen Pfads, „.“ und „..“ aufgelöst */
const steps = (p: string) => { const out: string[] = []; for (const [i, s] of (isWin(p) ? parts(p) : p.split('/')).entries()) if (s === '..') { if (out.length > 1) out.pop() } else if (i === 0 || s && s !== '.') out.push(s); return out }
/** Gleiche Datei, gleicher Schlüssel */
export const pathKey = (p: string) => { const k = steps(p).join('/'); return isWin(p) ? k.toLowerCase() : k }
export function relPath(file: string, to: string): string {
  if (!/^([a-z]:|[\\/])/i.test(to)) return to
  const a = steps(file).slice(0, -1), b = steps(to), win = isWin(file) && isWin(to), eq = (x: string, y: string) => win ? x.toLowerCase() === y.toLowerCase() : x === y; let i = 0
  while (i < a.length && i < b.length - 1 && eq(a[i], b[i])) i++
  // nur im selben Ordner oder darunter: Alles andere geht beim Verschieben eher kaputt, als dass es hilft
  return a.length && i === a.length ? './' + b.slice(i).join('/') : to
}
export function absPath(file: string, p: string): string {
  if (/^([a-z]:|[\\/])/i.test(p)) return p
  const sep = file.includes('\\') ? '\\' : '/', dir = file.replace(/[\\/][^\\/]*$/, '')
  return dir + sep + parts(p).filter(x => x && x !== '.' && x !== '..').join(sep)
}

// ---------- Lage ----------
export const mid = (b: Board): Vec2 => ({ x: (b.bbox.minX + b.bbox.maxX) / 2, y: (b.bbox.minY + b.bbox.maxY) / 2 })
/** Punkt der Platine in der Ebene des Verbunds */
export function place(b: Board, pose: Pose, p: Vec2): Vec2 {
  const c = mid(b), q = rotate({ x: pose.flip ? c.x - p.x : p.x - c.x, y: p.y - c.y }, pose.rot)
  return { x: q.x + pose.x, y: q.y + pose.y }
}
/** Zeigt der Stecker nach oben? */
const faceUp = (f: Footprint, flip: boolean, through: boolean) => ((f.side === 'top') !== flip) !== through
const ANGLED = /horizontal|angled|right[-_ ]?angle|abgewinkelt|liegend|[_-]RA([_-]|$)/i

/**
 * Abstand der Platinenflächen beim Stecken. 2,54 mm: übliche Stiftleiste (Kunststoff 2,54 mm) in einer Buchsenleiste mit 8,5 mm Höhe.
 * Andere Raster nur nach Verhältnis geschätzt; es gilt das Datenblatt.
 */
export const stackGap = (pitch?: number): number => pitch && (pitch < 2.4 || pitch > 2.7) ? Math.round(pitch * 43) / 10 : 11
const TOL = 0.35

export interface Fit { rot: number; flip: boolean; at: Vec2; /** Pin A → Pin B */ map: Record<string, string>; matched: number; of: number; /** gibt es eine zweite, um 180° gedrehte Stellung? */ both: boolean }
interface P { num: string; x: number; y: number }
const pinsOf = (f: Footprint): P[] => { const out: P[] = [], seen = new Set<string>(); for (const p of f.pads) if (isPin(p) && p.num !== '' && !seen.has(p.num)) { seen.add(p.num); out.push({ num: p.num, x: p.at.x, y: p.at.y }) } return out }
const centre = (l: P[]) => ({ x: l.reduce((s, p) => s + p.x, 0) / l.length, y: l.reduce((s, p) => s + p.y, 0) / l.length })

/** Wie weit zwei Pinnummern auseinander liegen; ohne Zahl (A1) zählt nur gleich oder verschieden */
const away = (p: string, q: string) => p === q ? 0 : Number.isFinite(+p) && Number.isFinite(+q) ? Math.abs(+p - +q) || 1 : 1

/** Platine B so drehen und schieben, dass ihre Pins auf denen von A liegen (Pins von A schon im Verbund). null = passt in keiner Stellung */
export function fitPins(a: P[], bBoard: Board, fb: Footprint, flip: boolean, turn = false): Fit | null {
  const raw = pinsOf(fb); if (a.length < 2 || raw.length < 2) return null
  const at0 = (rot: number) => raw.map(p => ({ num: p.num, ...place(bBoard, { x: 0, y: 0, z: 0, rot, flip }, p) }))
  const far = (l: P[]) => { const c = centre(l); let best = l[0], d = -1; for (const p of l) { const q = Math.hypot(p.x - c.x, p.y - c.y); if (q > d + 1e-6) { d = q; best = p } } return Math.atan2(-(best.y - c.y), best.x - c.x) * 180 / Math.PI }
  // Hauptachse: aus den zweiten Momenten, damit zweireihige Leisten nicht über die Diagonale verdreht werden
  const axis = (l: P[]) => { const c = centre(l); let xx = 0, yy = 0, xy = 0; for (const p of l) { const x = p.x - c.x, y = -(p.y - c.y); xx += x * x; yy += y * y; xy += x * y } return Math.hypot(xx - yy, 2 * xy) < 1e-6 * (xx + yy) ? far(l) : Math.atan2(2 * xy, xx - yy) * 90 / Math.PI }
  const base = axis(a) - axis(at0(0)), found: (Fit & { off: number })[] = []
  for (const k of [0, 180, 90, 270]) {
    const rot = (((Math.round((base + k) * 1000) / 1000) % 360) + 360) % 360, b = at0(rot), shifts: Vec2[] = []
    const ca = centre(a), cb = centre(b)
    if (a.length === b.length) shifts.push({ x: ca.x - cb.x, y: ca.y - cb.y })
    else for (const p of a) for (const q of [b[0], b[b.length - 1]]) shifts.push({ x: p.x - q.x, y: p.y - q.y })
    let best: (Fit & { off: number }) | null = null
    for (const at of shifts) {
      const map: Record<string, string> = {}, used = new Set<string>(); let off = 0, n = 0
      for (const p of a) { const q = b.find(q => !used.has(q.num) && Math.hypot(q.x + at.x - p.x, q.y + at.y - p.y) < TOL); if (q) { map[p.num] = q.num; used.add(q.num); n++; off += away(p.num, q.num) } }
      if (!best || n > best.matched || n === best.matched && off < best.off - 1e-9) best = { rot, flip, at, map, matched: n, of: Math.min(a.length, b.length), both: false, off }
    }
    if (best && best.matched === best.of) found.push(best)
  }
  if (!found.length) return null
  // Am ehesten gemeint: jede Nummer auf derselben, sonst die nächstliegenden (vertauschte Reihen vor einer halben Drehung). Einzelne
  // gleiche Nummern sagen nichts: Bei ungerader Spaltenzahl trifft die Mitte auch nach einer halben Drehung wieder sich selbst
  found.sort((x, y) => x.off - y.off)
  const other = found.find(f => Math.abs(Math.abs(f.rot - found[0].rot) - 180) < 0.01), pick = turn && other ? other : found[0]
  const { off: _, ...fit } = pick; return { ...fit, both: !!other }
}

/**
 * Zwei abgewinkelte Leisten: Die Platinen liegen in einer Ebene, Kante an Kante. Abstand der vordersten Pinreihen als Richtwert: bei 2,54 mm
 * ragt der Kunststoff der Stiftleiste gut 4 mm vor, die Buchse gut 10 mm (Umrisse der KiCad-Bibliothek). Andere Raster nach Verhältnis geschätzt.
 */
export const reachGap = (pitch?: number): number => pitch && (pitch < 2.4 || pitch > 2.7) ? Math.round(pitch * 55) / 10 : 14
/** Wohin ein abgewinkelter Stecker zeigt (Einheitsvektor auf der Platine): von den Pins zur Mitte seines Körpers. null = am Umriss nicht zu erkennen */
export function facing(f: Footprint): Vec2 | null {
  const bb = emptyBBox(), pins = pinsOf(f); for (const g of f.graphics) if (/\.(Fab|SilkS|CrtYd)$/.test(g.layer)) shapeBBox(g.shape, bb)
  if (!(bb.maxX > bb.minX) || !pins.length) return null
  // im System des Bauteils liegt der Körper genau in einer der vier Richtungen
  const c = centre(pins), q = rotate({ x: (bb.minX + bb.maxX) / 2 - c.x, y: (bb.minY + bb.maxY) / 2 - c.y }, -f.rot), far = Math.max(Math.abs(q.x), Math.abs(q.y)), side = Math.min(Math.abs(q.x), Math.abs(q.y))
  if (far < 0.8 || side > 0.5 * far) return null
  return rotate(Math.abs(q.x) > Math.abs(q.y) ? { x: Math.sign(q.x), y: 0 } : { x: 0, y: Math.sign(q.y) }, f.rot)
}
/** Lage von B, wenn zwei abgewinkelte Leisten ineinander stecken; der Grund als Text, wenn es nicht geht */
function fitFlat(A: Board, pa: Pose, fa: Footprint, B: Board, fb: Footprint, gap: number, through?: 'near' | 'far'): { pose: Pose; map: Record<string, string> } | string {
  const da = facing(fa), db = facing(fb); if (!da || !db) return `Am Umriss von ${!da ? fa.ref : fb.ref} ist nicht zu erkennen, wohin er zeigt. Die Platine bitte von Hand hinstellen.`
  const a = pinsOf(fa), b = pinsOf(fb), no = `Die Pins von ${fa.ref} und ${fb.ref} passen nicht zueinander (Raster, Reihen oder Pinzahl).`
  if (a.length !== b.length || a.length < 2) return no
  const up = faceUp(fa, pa.flip, through === 'near'), flip = faceUp(fb, false, through === 'far') !== up, zero: Pose = { x: 0, y: 0, z: 0, rot: 0, flip }
  const turn = (X: Board, p: Pose, d: Vec2) => { const o = place(X, p, { x: 0, y: 0 }), q = place(X, p, d); return { x: q.x - o.x, y: q.y - o.y } }, deg = (v: Vec2) => Math.atan2(-v.y, v.x) * 180 / Math.PI
  const dir = turn(A, pa, da), rot = (((Math.round((deg({ x: -dir.x, y: -dir.y }) - deg(turn(B, zero, db))) * 1000) / 1000) % 360) + 360) % 360
  // längs der Leiste (u) und vom Platinenrand her (v)
  const uv = (l: P[], d: Vec2) => l.map(p => ({ num: p.num, u: p.x * -dir.y + p.y * dir.x, v: p.x * d.x + p.y * d.y })), pA = a.map(p => ({ num: p.num, ...place(A, pa, p) })), pB = b.map(p => ({ num: p.num, ...place(B, { ...zero, rot }, p) }))
  const x = uv(pA, dir), y = uv(pB, { x: -dir.x, y: -dir.y }), front = (l: { v: number }[]) => Math.max(...l.map(p => p.v)), fx = front(x), fy = front(y), cx = centre(pA), cy = centre(pB), ux = cx.x * -dir.y + cx.y * dir.x, uy = cy.x * -dir.y + cy.y * dir.x
  const map: Record<string, string> = {}, used = new Set<string>()
  for (const p of x) { const q = y.find(q => !used.has(q.num) && Math.abs((p.u - ux) - (q.u - uy)) < TOL && Math.abs((fx - p.v) - (fy - q.v)) < TOL); if (!q) return no; used.add(q.num); map[p.num] = q.num }
  // vorderste Reihe von B liegt um den Abstand vor der von A; längs decken sich die Mitten
  const along = fx + gap + fy, side = ux - uy, at = { x: dir.x * along - dir.y * side, y: dir.y * along + dir.x * side }
  return { pose: { x: at.x, y: at.y, z: up ? pa.z + A.thickness - B.thickness : pa.z, rot, flip }, map }
}

export interface PlugState { plug: Plug; ok: boolean; /** beide abgewinkelt: Platinen in einer Ebene, gap zählt zwischen den vordersten Pinreihen */ flat?: boolean; /** Platinenabstand und ob er nur ein Richtwert ist */ gap: number; guess: boolean; why?: string; both?: boolean; map?: Record<string, string>; report?: MateReport; /** B hängt an A oder umgekehrt; undefined = beide lagen schon fest */ moved?: string }
export interface Layout { poses: Map<string, Pose>; plugs: PlugState[]; /** Platinen, deren Lage aus einer Steckverbindung folgt */ held: Set<string> }

/** Alle Lagen ausrechnen: freie Platinen wie gespeichert, gesteckte folgen ihrer Gegenplatine */
export function layoutSystem(s: System, boards: ReadonlyMap<string, Board>): Layout {
  const poses = new Map<string, Pose>(), held = new Set<string>(), state = new Map<Plug, PlugState>(), boardOf = (id: string) => boards.get(id)
  const fp = (e: PlugEnd) => boardOf(e.board)?.footprints.find(f => f.ref === e.ref && isConnector(f))
  const bentAt = (e: PlugEnd) => { const f = fp(e); return !!f && ANGLED.test(`${f.lib} ${f.value}`) }, flat = (pl: Plug) => bentAt(pl.a) && bentAt(pl.b)
  const gapOf = (pl: Plug) => { const b = boardOf(pl.a.board), f = fp(pl.a); return pl.gap ?? (flat(pl) ? reachGap : stackGap)(b && f ? connInfo(b, f).pitch : undefined) }
  const fail = (pl: Plug, why: string) => state.set(pl, { plug: pl, ok: false, ...(flat(pl) ? { flat: true } : {}), gap: gapOf(pl), guess: pl.gap === undefined, why })
  const can = s.plugs.filter(pl => {
    const A = boardOf(pl.a.board), B = boardOf(pl.b.board), fa = fp(pl.a), fb = fp(pl.b)
    if (!A || !B) { fail(pl, 'Eine der Platinen ist nicht geladen.'); return false }
    if (!fa || !fb) { fail(pl, `Stecker ${!fa ? pl.a.ref : pl.b.ref} gibt es auf der Platine nicht mehr.`); return false }
    if (bentAt(pl.a) !== bentAt(pl.b)) { fail(pl, `${bentAt(pl.a) ? pl.a.ref : pl.b.ref} ist abgewinkelt, ${bentAt(pl.a) ? pl.b.ref : pl.a.ref} nicht: Eine Platine stünde senkrecht auf der anderen. Das kann BoardLab nicht darstellen, die Platinen bitte nebeneinander stellen.`); return false }
    return true
  })
  const mateOf = (pl: Plug, map: Record<string, string>): MateReport | undefined => { try { return checkMate(boardOf(pl.a.board)!, pl.a.ref, boardOf(pl.b.board)!, pl.b.ref, 'custom', map, s.boards.find(b => b.id === pl.b.board)?.name ?? 'Gegenplatine') } catch { return undefined } }
  /** Von der festen Platine aus die andere hinstellen */
  const hang = (pl: Plug, from: 'a' | 'b'): boolean => {
    const e = pl[from], o = pl[from === 'a' ? 'b' : 'a'], pose = poses.get(e.board)!, E = boardOf(e.board)!, O = boardOf(o.board)!, fe = fp(e)!, fo = fp(o)!, gap = gapOf(pl)
    const up = faceUp(fe, pose.flip, pl.through === from), flip = faceUp(fo, false, pl.through !== undefined && pl.through !== from) === up
    if (flat(pl)) {
      const r = fitFlat(E, pose, fe, O, fo, gap, pl.through === undefined ? undefined : pl.through === from ? 'near' : 'far'); if (typeof r === 'string') { fail(pl, r); return false }
      poses.set(o.board, r.pose); held.add(o.board); const map = from === 'a' ? r.map : Object.fromEntries(Object.entries(r.map).map(([x, y]) => [y, x]))
      state.set(pl, { plug: pl, ok: true, flat: true, gap, guess: pl.gap === undefined, both: false, map, report: mateOf(pl, map), moved: o.board }); return true
    }
    const fit = fitPins(pinsOf(fe).map(p => ({ num: p.num, ...place(E, pose, p) })), O, fo, flip, pl.turn)
    if (!fit) { fail(pl, `Die Pins von ${e.ref} und ${o.ref} liegen in keiner Stellung aufeinander (Raster, Reihen oder Pinzahl).`); return false }
    poses.set(o.board, { x: fit.at.x, y: fit.at.y, z: up ? pose.z + E.thickness + gap : pose.z - gap - O.thickness, rot: fit.rot, flip }); held.add(o.board)
    const map = from === 'a' ? fit.map : Object.fromEntries(Object.entries(fit.map).map(([x, y]) => [y, x]))
    state.set(pl, { plug: pl, ok: true, gap, guess: pl.gap === undefined, both: fit.both, map, report: mateOf(pl, map), moved: o.board }); return true
  }
  const open = new Set(can)
  // Erste Platine eines zusammengesteckten Stapels steht frei, der Rest folgt ihr
  for (const b of s.boards) {
    if (!boards.has(b.id) || poses.has(b.id)) continue
    poses.set(b.id, b.pose)
    for (let again = true; again;) { again = false
      for (const pl of [...open]) { const a = poses.has(pl.a.board), c = poses.has(pl.b.board); if (a === c) continue; open.delete(pl); if (hang(pl, a ? 'a' : 'b')) again = true } }
  }
  // Übrige Verbindungen zwischen Platinen, die schon liegen: passen sie dazu?
  for (const pl of open) {
    if (flat(pl)) {
      const A = boardOf(pl.a.board)!, B = boardOf(pl.b.board)!, now = poses.get(pl.b.board)!, r = fitFlat(A, poses.get(pl.a.board)!, fp(pl.a)!, B, fp(pl.b)!, gapOf(pl), pl.through === undefined ? undefined : pl.through === 'a' ? 'near' : 'far')
      const p0 = { x: 0, y: 0 }, p = typeof r === 'string' ? p0 : place(B, r.pose, fp(pl.b)!.at), q = place(B, now, fp(pl.b)!.at), off = Math.hypot(p.x - q.x, p.y - q.y)
      if (typeof r === 'string') fail(pl, r)
      else if (off > TOL || r.pose.flip !== now.flip || Math.abs(r.pose.z - now.z) > 0.3 || Math.abs(Math.sin((r.pose.rot - now.rot) * Math.PI / 360)) > 0.005) fail(pl, `${pl.a.ref} und ${pl.b.ref} liegen nicht voreinander. Die Platinen hängen schon über eine andere Verbindung zusammen.`)
      else state.set(pl, { plug: pl, ok: true, flat: true, gap: gapOf(pl), guess: pl.gap === undefined, map: r.map, report: mateOf(pl, r.map) })
      continue
    }
    const A = boardOf(pl.a.board)!, B = boardOf(pl.b.board)!, a = pinsOf(fp(pl.a)!).map(p => ({ num: p.num, ...place(A, poses.get(pl.a.board)!, p) })), b = pinsOf(fp(pl.b)!).map(p => ({ num: p.num, ...place(B, poses.get(pl.b.board)!, p) }))
    const map: Record<string, string> = {}, used = new Set<string>(); for (const p of a) { const q = b.find(q => !used.has(q.num) && Math.hypot(q.x - p.x, q.y - p.y) < TOL); if (q) { map[p.num] = q.num; used.add(q.num) } }
    const n = Object.keys(map).length, c = Math.hypot(centre(a).x - centre(b).x, centre(a).y - centre(b).y)
    if (n < Math.min(a.length, b.length)) fail(pl, `${pl.a.ref} und ${pl.b.ref} liegen nicht aufeinander, Versatz ${c.toFixed(1).replace('.', ',')} mm. Die Platinen hängen schon über eine andere Verbindung zusammen.`)
    else {
      const pa = poses.get(pl.a.board)!, pb = poses.get(pl.b.board)!, real = pb.z > pa.z ? pb.z - pa.z - A.thickness : pa.z - pb.z - B.thickness, up = faceUp(fp(pl.a)!, pa.flip, pl.through === 'a'), down = faceUp(fp(pl.b)!, pb.flip, pl.through === 'b')
      if (up === down || up !== pb.z > pa.z) fail(pl, `${pl.a.ref} und ${pl.b.ref} zeigen nicht zueinander.`)
      else if (Math.abs(real - gapOf(pl)) > 0.3 && pl.gap !== undefined) fail(pl, `Der Abstand ${real.toFixed(1).replace('.', ',')} mm aus der anderen Verbindung passt nicht zu ${pl.gap.toFixed(1).replace('.', ',')} mm.`)
      else state.set(pl, { plug: pl, ok: true, gap: real, guess: pl.gap === undefined, map, report: mateOf(pl, map) })
    }
  }
  return { poses, plugs: s.plugs.map(p => state.get(p)!), held }
}

/** Freier Platz rechts neben allem, was schon steht */
export function freeSpot(s: System, boards: ReadonlyMap<string, Board>, b: Board): Pose {
  const l = layoutSystem(s, boards); let right = -Infinity
  for (const [id, p] of l.poses) { const o = boards.get(id)!; for (const x of [o.bbox.minX, o.bbox.maxX]) for (const y of [o.bbox.minY, o.bbox.maxY]) right = Math.max(right, place(o, p, { x, y }).x) }
  return { x: right === -Infinity ? 0 : Math.round((right + 10 + (b.bbox.maxX - b.bbox.minX) / 2) * 10) / 10, y: 0, z: 0, rot: 0, flip: false }
}
/** Steckverbinder, die zu diesem passen könnten: gleiche Pinzahl und gleiches Raster, je Platine */
export function partnersFor(board: Board, ref: string, other: Board): string[] {
  const f = board.footprints.find(x => x.ref === ref); if (!f) return []
  const a = connInfo(board, f)
  return other.footprints.filter(isConnector).map(o => connInfo(other, o)).filter(o => o.pins.length === a.pins.length && (!o.pitch || !a.pitch || Math.abs(o.pitch - a.pitch) < 0.05)).sort((x, y) => Number(x.gender === a.gender) - Number(y.gender === a.gender)).map(o => o.ref)
}
