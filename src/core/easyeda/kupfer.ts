// Kupfer in EasyEDA stellenweise ändern: einzelne Bahnen und Vias, Masse-Vias, breitere Bahnen. Gerechnet und geprüft wird an dem Stand, den
// EasyEDA zuletzt gespeichert hat; gezeichnet wird in EasyEDA (mcp/easyeda/scripts.ts, DRAW). Reine Rechnung, keine Verbindung nach draußen.
import { runDrc, type DrcKind } from '../drc'
import { analyzeCopper } from '../edit/copper'
import { angleOff, arcPoints, distToSegment, rotate } from '../geom'
import { routeAll, type RouteAllOptions } from '../edit/routeAll'
import type { Board, Track, Vec2, Via } from '../model'
import type { Step } from '../quality/critique'
import { NEAR, newViolations, refilled } from '../review/limits'
import { forRouting, limitsOf, netRules, rulesOf } from '../rules'

export interface Area { x: number; y: number; width: number; height: number }
export interface CopperEdit {
  tracks?: { net: string; layer: string; width?: number; points: [number, number][] }[]
  vias?: { net: string; x: number; y: number }[]
  remove?: { net: string; layer?: string; area?: Area; at?: [number, number] }[]
}
export interface CopperChange { cut: { tracks: Track[]; vias: Via[] }; add: { tracks: Track[]; vias: Via[] } }
export const copperChange = (a: Board, b: Board): CopperChange => {
  const less = <T>(x: T[], y: T[]) => { const s = new Set(y); return x.filter(t => !s.has(t)) }
  // Bögen, die nur als neues Objekt dastehen: In EasyEDA bleiben sie unberührt liegen
  const arc = (t: Track) => t.m ? [t.layer, t.net, t.w, t.a.x, t.a.y, t.m.x, t.m.y, t.b.x, t.b.y].join() : '', arcs = (l: Track[]) => new Set(l.map(arc).filter(Boolean)), was = arcs(a.tracks), now = arcs(b.tracks)
  return { cut: { tracks: less(a.tracks, b.tracks).filter(t => !now.has(arc(t))), vias: less(a.vias, b.vias) }, add: { tracks: less(b.tracks, a.tracks).filter(t => !was.has(arc(t))), vias: less(b.vias, a.vias) } }
}
/** Mit dem Abstand prüfen, den EasyEDA zu Pads und Vias verlangt, nicht mit dem kleinsten der Datei */
const strict = (b: Board) => refilled(forRouting(b))
/** Schmaler wird keine Bahn: das Kleinste, was der Fertiger zusagt */
const fabWidth = (b: Board) => limitsOf(rulesOf(b), b).track
/** Abstand zur Mitte einer Leiterbahn, bei Bögen zum Bogen und nicht zur Sehne */
const distToTrack = (p: Vec2, t: Track): number => { if (!t.m) return distToSegment(p, t.a, t.b); const l = arcPoints(t.a, t.m, t.b, 0.2); return Math.min(...l.slice(1).map((q, i) => distToSegment(p, l[i], q))) }
/** Neue Vias dürfen auch keine Bohrung doppeln oder zu dicht neben eine andere setzen */
const DRILLED: ReadonlySet<DrcKind> = new Set<DrcKind>([...NEAR, 'holes', 'via', 'ring'])

/** Bahnen und Vias einsetzen oder entfernen; wirft, wenn etwas schräg liegt, nichts trifft oder einen neuen Verstoß brächte */
export function editCopper(board: Board, e: CopperEdit): Board {
  const net = (n: string) => { const i = board.nets.indexOf(n); if (i < 1) throw new Error(`Das Netz „${n}" gibt es auf der Platine nicht.`); return i }
  const lay = (l: string) => { if (!board.copperLayers.includes(l)) throw new Error(`Die Lage ${l} gibt es nicht. Möglich: ${board.copperLayers.join(', ')}.`); return l }
  let tracks = board.tracks, vias = board.vias
  for (const r of e.remove ?? []) {
    const n = net(r.net), l = r.layer && lay(r.layer), a = r.area, on = (p: Vec2) => !a || p.x >= a.x - 1e-3 && p.x <= a.x + a.width + 1e-3 && p.y >= a.y - 1e-3 && p.y <= a.y + a.height + 1e-3
    let t = tracks.filter(t => t.net === n && (!l || t.layer === l) && (t.m ? arcPoints(t.a, t.m, t.b, 0.2) : [t.a, t.b]).every(on)), v = l ? [] : vias.filter(v => v.net === n && on(v.at))
    if (r.at) { const p = { x: r.at[0], y: r.at[1] }; t = t.filter(t => distToTrack(p, t) <= t.w / 2 + 0.1); v = v.filter(v => Math.hypot(v.at.x - p.x, v.at.y - p.y) <= v.d / 2 + 0.1) }
    if (!t.length && !v.length) throw new Error(`Dort liegt keine Leiterbahn${l ? '' : ' und kein Via'} von ${r.net}. Mit area zählen nur Stücke, die ganz im Rechteck liegen.`)
    const gone = new Set<Track | Via>([...t, ...v]); tracks = tracks.filter(x => !gone.has(x)); vias = vias.filter(x => !gone.has(x))
  }
  const nr = netRules(board), base: Board = { ...board, tracks, vias }, more: Track[] = []
  for (const t of e.tracks ?? []) {
    const n = net(t.net), l = lay(t.layer), least = Math.max(fabWidth(board), nr[n]?.trackWidth ?? 0), w = t.width ?? Math.max(nr[n]?.width ?? rulesOf(board).trackWidth, least), had = more.length
    if (w < least - 1e-6) throw new Error(`Leiterbahn ${t.net}: ${String(w).replace('.', ',')} mm ist zu schmal, mindestens ${String(least).replace('.', ',')} mm. Nichts geändert.`)
    t.points.slice(1).forEach(([x, y], i) => {
      const a = { x: t.points[i][0], y: t.points[i][1] }, dx = Math.abs(x - a.x), dy = Math.abs(y - a.y)
      const len = Math.hypot(dx, dy); if (len < 1e-3) return
      if (len < 0.01) throw new Error(`Leiterbahn ${t.net}: Das Stück bei ${x}/${y} ist kürzer als 0,01 mm. Den Punkt weglassen.`)
      // Kurze Stücke dürfen nur so viel danebenliegen, wie ihre Länge hergibt (0,3°); ab 0,05 mm ist ein Tausendstel Rundung erlaubt
      if (Math.min(dx, dy, Math.abs(dx - dy)) > Math.min(2e-3, Math.max(len < 0.05 ? 0 : 1.1e-3, len * 5e-3))) throw new Error(`Leiterbahn ${t.net}: Das Stück von ${a.x}/${a.y} nach ${x}/${y} liegt schräg. Nur waagerecht, senkrecht oder 45°: einen Eckpunkt dazwischen setzen.`)
      more.push({ layer: l, a, b: { x, y }, w, net: n })
    })
    if (more.length === had) throw new Error(`Leiterbahn ${t.net}: Die Punkte ergeben keine Strecke. Nichts geändert.`)
  }
  const now: Board = { ...base, tracks: [...tracks, ...more], vias: [...vias, ...(e.vias ?? []).map((v): Via => { const n = net(v.net); return { at: { x: v.x, y: v.y }, ...nr[n].via, net: n } })] }
  if (more.length || e.vias?.length) { const bad = newViolations(runDrc(strict(base)).violations, strict(now), DRILLED); if (bad.n) throw new Error(`Nichts geändert, denn das brächte ${bad.text}`) }
  return now
}

/** Angaben zum Verlegen gegen die Netzliste prüfen, bevor irgendetwas geschieht */
export function checkWish(nets: string[], a: { widths?: Record<string, number>; pairs?: [string, string][] }): void {
  const no = (t: string) => { throw new Error(`${t} Nichts geändert.`) }, pairs = a.pairs ?? [], used = new Set<string>()
  for (const n of [...Object.keys(a.widths ?? {}), ...pairs.flat()]) if (nets.indexOf(n) < 1) no(n ? `Das Netz „${n}" gibt es auf der Platine nicht.` : 'Ein Netzname ist leer.')
  for (const [p, n] of pairs) { if (p === n) no(`Ein Paar braucht zwei verschiedene Netze, angegeben ist zweimal ${p}.`); for (const x of [p, n]) { if (used.has(x)) no(`Das Netz ${x} steht in zwei Paaren.`); used.add(x) } }
}

/** Netze mit Kupferfläche: Sie laufen über die Fläche und Vias, nicht als dünne Bahn */
export const planeNets = (b: Board): string[] => [...new Set((b.pours ?? []).filter(p => p.net > 0).map(p => b.nets[p.net]))]
/** Innenlage, die ab vier Lagen als geschlossene Masselage frei bleiben soll: die erste mit einer Fläche, Masse zuerst. index zählt die Innenlagen ab 0 */
export function planeLayer(b: Board): { index: number; net: string } | null {
  if (b.copperLayers.length < 4) return null
  const inner = b.copperLayers.slice(1, -1), all = (b.pours ?? []).filter(p => p.net > 0 && inner.includes(p.layer)).map(p => ({ index: inner.indexOf(p.layer), net: b.nets[p.net] })).sort((x, y) => +/gnd|vss/i.test(y.net) - +/gnd|vss/i.test(x.net) || x.index - y.index)
  return all[0] ?? null
}
/** Signalnetze, die der Router von EasyEDA offen ließ oder zu dicht legte: Sie werden noch einmal für sich verlegt */
export function badNets(board: Board): string[] {
  const planes = new Set(planeNets(board)), out = new Set<string>(), d = runDrc(strict(board)), add = (n: number) => { const x = board.nets[n]; if (n > 0 && x && !planes.has(x)) out.add(x) }
  const holes = [...board.vias.map(x => ({ at: x.at, r: x.drill / 2 })), ...board.footprints.flatMap(f => f.pads.flatMap(p => p.drill ? [{ at: p.at, r: Math.max(p.drill.d, p.drill.w ?? 0) / 2 }] : []))]
  for (const w of d.airwires) add(w.net)
  for (const v of d.violations) if (v.severity === 'error' && (v.kind === 'short' || v.kind === 'clearance' || v.kind === 'volt' || v.kind === 'edge' || v.kind === 'holeCu' || v.kind === 'keepout')) {
    // Rundungsreste von wenigen Tausendsteln zählen nicht (easeCopper)
    if (v.kind === 'clearance' && v.value !== undefined && v.limit !== undefined && v.limit - v.value < 0.01) continue
    for (const t of board.tracks) if ((!v.layer || t.layer === v.layer) && distToTrack(v.at, t) < t.w / 2 + 0.2) add(t.net)
  } else if (v.severity === 'error' && v.kind === 'holes') {
    // Der Ort ist die Mitte zwischen den beiden Bohrungen: Das Netz des Vias neu verlegen, das eines Bauteilpads hilft nicht. Im Raster liegen weiter weg noch andere Bohrungen spiegelbildlich dazu, gemeint ist das Paar mit dem gemeldeten Abstand
    for (const x of board.vias) { const o = { x: 2 * v.at.x - x.at.x, y: 2 * v.at.y - x.at.y }; if (holes.some(h => Math.hypot(h.at.x - o.x, h.at.y - o.y) < 0.05 && Math.hypot(x.at.x - o.x, x.at.y - o.y) < (v.value ?? 0) + x.drill / 2 + h.r + 0.05)) add(x.net) }
  }
  return [...out]
}
/** Netze mit Bahnen, die weder gerade noch im 45°-Winkel laufen */
export const skewNets = (b: Board): string[] => [...new Set(b.tracks.filter(t => { const dx = t.b.x - t.a.x, dy = t.b.y - t.a.y, a = Math.abs(Math.atan2(dy, dx) * 180 / Math.PI) % 45; return !t.m && Math.min(a, 45 - a) > 0.3 && Math.hypot(dx, dy) > 0.05 }).map(t => b.nets[t.net]).filter(Boolean))]
/** Die schnelle Stufe von EasyEDA (4.1.128) legt auf manchen mehrlagigen Platinen die Bahnen der Unterseite auf die letzte Innenlage und umgekehrt. Getauscht wird nur, wenn dadurch mindestens die Hälfte der Fehler verschwindet; sonst null */
export function unswapLayers(b: Board): Board | null {
  const low = b.copperLayers[b.copperLayers.length - 1], inner = b.copperLayers[b.copperLayers.length - 2]; if (b.copperLayers.length < 4) return null
  const flat = new Set(planeNets(b)), to: Record<string, string> = { [low]: inner, [inner]: low }, next = { ...b, tracks: b.tracks.map(t => to[t.layer] && !t.m && !flat.has(b.nets[t.net]) ? { ...t, layer: to[t.layer] } : t) }
  const bad = (x: Board) => runDrc(refilled(x)).violations.filter(v => v.severity === 'error').length, was = bad(b); return was && bad(next) * 2 <= was ? next : null
}
/** Pads der Flächennetze über kurze Bahn und Via anbinden. asIs: mit der Füllung aus EasyEDA rechnen, sie fällt an engen Stellen etwas anders aus als die eigene */
export function joinPlanes(board: Board, routing: Pick<RouteAllOptions, 'width' | 'via' | 'viaFor' | 'layerFirst'>, asIs = false, budget = 15_000): Board {
  const nets = planeNets(board).map(n => board.nets.indexOf(n)); if (!nets.length) return board
  const b = asIs ? board : refilled(board), r = routeAll(b, { ...routing, nets, passes: 2, budget }).board, c = copperChange(b, r)
  return { ...board, tracks: [...board.tracks.filter(t => !c.cut.tracks.includes(t)), ...c.add.tracks], vias: [...board.vias.filter(v => !c.cut.vias.includes(v)), ...c.add.vias] }
}

/** Netze, deren vorhandene Bahnen bleiben sollen, wie sie sind (held) */
const NONE: ReadonlySet<number> = new Set()
/** Rastreste: Krümel und schräge Stücke von wenigen Hundertsteln, mit denen der Router vom Raster auf die Padmitte springt. Die Bahn überdeckt die Stelle ohnehin; bliebe danach etwas offen, bleiben sie */
export function dropSnaps(board: Board, held: ReadonlySet<number> = NONE, max = 0.05): Board {
  const stub = new Set(board.tracks.filter(t => { if (held.has(t.net)) return false; const l = Math.hypot(t.b.x - t.a.x, t.b.y - t.a.y); return !t.m && (l <= 0.01 || l <= Math.min(max, t.w / 2) && angleOff(t.a, t.b) > 0.3) })); if (!stub.size) return board
  const wires = (b: Board) => { const m = new Map<number, number>(); for (const w of runDrc(b).airwires) m.set(w.net, (m.get(w.net) ?? 0) + 1); return m }
  const was = wires(board), now = wires({ ...board, tracks: board.tracks.filter(t => !stub.has(t)) })
  const tracks = board.tracks.filter(t => !stub.has(t) || (now.get(t.net) ?? 0) > (was.get(t.net) ?? 0)); return tracks.length === board.tracks.length ? board : { ...board, tracks }
}
/** Große SMD-Pads eines Flächennetzes ohne eigenes Via (Kühlpads) direkt im Pad an die Fläche anbinden: bis zu neun Vias im Abstand von 1,2 mm, notfalls eines dort, wo gerade Platz ist */
export function padVias(board: Board, wires: { net: number; a: Vec2; b: Vec2 }[], budget = 12_000): Board {
  const planes = new Set(planeNets(board)), nr = netRules(board), end = Date.now() + budget, all = board.footprints.flatMap(f => f.pads); let b = board
  // Erst grob gegen fremdes Kupfer aussieben: Die volle Regelprüfung je Stelle dauert auf großen Platinen eine Sekunde
  const free = (q: Vec2, net: number, size: number, gap = size / 2 + rulesOf(board).clearance) => !b.tracks.some(t => t.net !== net && distToSegment(q, t.a, t.b) < t.w / 2 + gap) && !b.vias.some(v => Math.hypot(v.at.x - q.x, v.at.y - q.y) < v.d / 2 + (v.net === net ? size / 2 : gap))
    && !all.some(o => o.net !== net && Math.abs(o.at.x - q.x) + Math.abs(o.at.y - q.y) < o.size.x + o.size.y + 2 * gap && (l => Math.hypot(Math.max(Math.abs(l.x) - o.size.x / 2, 0), Math.max(Math.abs(l.y) - o.size.y / 2, 0)) < gap - 0.02)(rotate({ x: q.x - o.at.x, y: q.y - o.at.y }, -o.rot)))
  for (const p of all) {
    const size = nr[p.net]?.via.d ?? 0
    if (p.type !== 'smd' || p.poly || Math.min(p.size.x, p.size.y) < size + 0.4 || !planes.has(board.nets[p.net]) || !p.layers.some(l => board.copperLayers.includes(l))) continue
    const local = (q: Vec2) => rotate({ x: q.x - p.at.x, y: q.y - p.at.y }, -p.rot), inside = (q: Vec2) => { const l = local(q); return Math.abs(l.x) <= p.size.x / 2 + 0.01 && Math.abs(l.y) <= p.size.y / 2 + 0.01 }
    if (!wires.some(w => w.net === p.net && (inside(w.a) || inside(w.b))) || b.vias.some(v => v.net === p.net && inside(v.at))) continue
    const reach = (n: number) => n / 2 - size / 2 - 0.1, grid = (pitch: number) => { const axis = (r: number) => { const k = Math.floor(2 * r / pitch); return Array.from({ length: k + 1 }, (_, i) => (i - k / 2) * pitch) }; return axis(reach(p.size.x)).flatMap(x => axis(reach(p.size.y)).map(y => ({ x, y }))).sort((u, v) => Math.hypot(u.x, u.y) - Math.hypot(v.x, v.y)) }
    let n = 0; const put = (l: Vec2) => { const d = rotate(l, p.rot); if (Date.now() > end || !free({ x: p.at.x + d.x, y: p.at.y + d.y }, p.net, size)) return; try { b = editCopper(b, { vias: [{ net: board.nets[p.net], x: r3(p.at.x + d.x), y: r3(p.at.y + d.y) }] }); n++ } catch { /* dort ist kein Platz */ } }
    for (const l of grid(1.2)) if (n < 9) put(l)
    if (!n) for (const l of grid(0.3)) { put(l); if (n) break }
  }
  return b
}
const r3 = (n: number) => Math.round(n * 1000) / 1000

/** Kurze Lücken in Flächennetzen, die nach dem Anbinden bleiben (Felder eines Kühlpads, Inseln der Füllung), mit einer Bahn schließen. Gerechnet wird mit der Füllung aus EasyEDA */
export function closeGaps(board: Board, wires: { net: number; a: Vec2; b: Vec2 }[], reach = 4): Board {
  const planes = new Set(planeNets(board)); let b = board
  for (const x of wires) {
    if (!planes.has(board.nets[x.net]) || Math.hypot(x.b.x - x.a.x, x.b.y - x.a.y) > reach) continue
    const dx = x.b.x - x.a.x, dy = x.b.y - x.a.y, d = Math.min(Math.abs(dx), Math.abs(dy)), k = { x: x.a.x + Math.sign(dx) * d, y: x.a.y + Math.sign(dy) * d }, k2 = { x: x.b.x - Math.sign(dx) * d, y: x.b.y - Math.sign(dy) * d }
    const layers = [board.copperLayers[0], board.copperLayers[board.copperLayers.length - 1]].filter(l => [x.a, x.b].every(p => board.footprints.some(f => f.pads.some(q => q.net === x.net && q.layers.includes(l) && Math.hypot(q.at.x - p.x, q.at.y - p.y) < Math.max(q.size.x, q.size.y))) || board.vias.some(v => v.net === x.net && Math.hypot(v.at.x - p.x, v.at.y - p.y) < 0.1)))
    try_: for (const layer of layers) for (const mid of [k, k2]) try { b = editCopper(b, { tracks: [{ net: board.nets[x.net], layer, points: [[x.a.x, x.a.y], [mid.x, mid.y], [x.b.x, x.b.y]] }] }); break try_ } catch { /* dort ist kein Platz */ }
  }
  return b
}
/** Der Router von EasyEDA rundet Abstände auf 0,01 mm und unterschreitet damit seine eigene Regel um wenige Tausendstel: Bahn oder Via wird dort um so viel schmaler */
export function easeCopper(board: Board, held: ReadonlySet<number> = NONE): Board {
  const r = rulesOf(board), need = Math.max(r.clearance, r.clearanceStd ?? 0), sharp: Board = { ...refilled(forRouting(board)), rules: { ...r, clearance: need + 0.005 } }
  // Unter die Mindestbreite geht keine Bahn, unter die Sollbreite höchstens 2 % (weniger als die Fertigungstoleranz). Sonst gibt die Bahn oder das Via daneben nach
  const own = netRules(board), less = (w: number, miss: number) => Math.floor((w - 2 * miss - 1e-6) * 1000) / 1000, least = (t: Track) => Math.max(fabWidth(board), Math.min(t.w, Math.max(own[t.net]?.trackWidth ?? 0, 0.98 * (own[t.net]?.width ?? r.trackWidth))))
  const ring = 2 * Math.max(0.1, limitsOf(r, board).viaRing), thin = new Map<Track, number>(), small = new Map<Via, number>()
  // Nur Kupfer, das selbst zu dicht liegt: Neben einem Pad beginnt oft auch eine Bahn seines eigenen Netzes, die niemandem zu nahe kommt
  const cu = analyzeCopper(sharp, need, true, undefined, false, (a, b) => a.net !== b.net), close = new Set<Track | Via>()
  for (const p of cu.pairs) if (p.gap < need - 1e-4 && p.gap >= need - 0.01) for (const o of [cu.owners[p.a], cu.owners[p.b]]) { const x = o.kind === 'track' ? board.tracks[o.i] : o.kind === 'via' ? board.vias[o.i] : undefined; if (x) close.add(x) }
  for (const v of runDrc(sharp).violations) {
    if (v.kind !== 'clearance' || v.value === undefined || v.value >= need - 1e-4 || v.value < need - 0.01) continue
    // Neben einem Via nennt die Prüfung dessen Mitte
    const hub = board.vias.find(x => Math.hypot(x.at.x - v.at.x, x.at.y - v.at.y) < 1e-3)
    const miss = need - v.value, t = board.tracks.filter(t => close.has(t) && !t.m && !held.has(t.net) && t.net !== hub?.net && (!v.layer || t.layer === v.layer) && distToSegment(v.at, t.a, t.b) < t.w / 2 + need + (hub ? hub.d / 2 : 0) && less(t.w, miss) >= least(t))
    if (t.length) for (const x of t) thin.set(x, Math.max(thin.get(x) ?? 0, miss)); else for (const x of board.vias) if (close.has(x) && !held.has(x.net) && Math.hypot(x.at.x - v.at.x, x.at.y - v.at.y) < x.d / 2 + need) small.set(x, Math.max(small.get(x) ?? 0, miss))
  }
  if (!thin.size && !small.size) return board
  return {
    ...board, tracks: board.tracks.map(t => { const m = thin.get(t), w = m ? less(t.w, m) : t.w; return m && w >= least(t) ? { ...t, w } : t }),
    vias: board.vias.map(v => { const m = small.get(v), d = m ? less(v.d, m) : v.d; return m && d >= (own[v.net]?.viaDia ?? r.viaDia) && d - v.drill >= ring ? { ...v, d } : v })
  }
}

/** Leitungszüge: Stücke eines Netzes, die ohne Abzweig aneinander hängen, auf derselben Lage. Ein Zug behält eine einzige Breite */
function runsOf(b: Board, only: ReadonlySet<Track>): Track[][] {
  const key = (t: Track, p: Vec2) => `${t.net} ${t.layer} ${Math.round(p.x * 100)} ${Math.round(p.y * 100)}`, at = new Map<string, Track[]>()
  for (const t of only) for (const p of [t.a, t.b]) at.set(key(t, p), [...(at.get(key(t, p)) ?? []), t])
  const seen = new Set<Track>(), out: Track[][] = [], via = new Set(b.vias.map(v => `${v.net} ${Math.round(v.at.x * 100)} ${Math.round(v.at.y * 100)}`))
  for (const t of only) if (!seen.has(t)) {
    const run: Track[] = [], todo = [t]; seen.add(t)
    while (todo.length) { const x = todo.pop()!; run.push(x); for (const p of [x.a, x.b]) { const l = at.get(key(x, p))!; if (l.length !== 2 || via.has(`${x.net} ${Math.round(p.x * 100)} ${Math.round(p.y * 100)}`)) continue; const o = l[0] === x ? l[1] : l[0]; if (!seen.has(o)) { seen.add(o); todo.push(o) } } }
    out.push(run)
  }
  return out
}
/** Netze, die schon Leiterbahnen oder Vias haben */
export const copperNets = (b: Board): string[] => [...new Set([...b.tracks, ...b.vias].map(x => b.nets[x.net]))].filter(Boolean)
/** Schmalere Bahnen der genannten Netze breiter machen, wo Platz ist, je Leitungszug gleichmäßig. tight: Netze, bei denen Engstellen schmaler bleiben */
export function widenTracks(board: Board, widths: Record<string, number>, held: ReadonlySet<number> = NONE): { board: Board; tight: string[]; /** Netze, deren Bahnen bleiben sollten */ kept?: string[] } {
  const kept = Object.keys(widths).filter(n => held.has(board.nets.indexOf(n))); if (kept.length) return { ...widenTracks(board, Object.fromEntries(Object.entries(widths).filter(([n]) => !kept.includes(n)))), kept }
  const want = new Map(Object.entries(widths).map(([n, w]) => [board.nets.indexOf(n), w] as const).filter(([n]) => n > 0))
  const todo = new Set(board.tracks.filter(t => !t.m && (want.get(t.net) ?? 0) > t.w + 1e-3)); if (!todo.size) return { board, tight: [] }
  const old = runDrc(strict(board)).violations, runs = runsOf(board, todo), runOf = new Map(runs.flatMap(r => r.map(t => [t, r] as const)))
  // Breiter als das Pad am Ende wird kein Zug: Sonst stünde ein Klecks über das Pad hinaus
  const pads = board.footprints.flatMap(f => f.pads.filter(p => want.has(p.net) && !p.drill)), cap = (r: Track[]) => Math.min(want.get(r[0].net)!, ...r.flatMap(t => [t.a, t.b].flatMap(p => pads.filter(q => q.net === t.net && Math.hypot(q.at.x - p.x, q.at.y - p.y) < 0.3).map(q => Math.max(t.w, Math.min(q.size.x, q.size.y))))))
  const now = new Map(runs.map(r => [r, cap(r)])), least = new Map(runs.map(r => [r, Math.min(...r.map(t => t.w))])), tight = () => [...new Set(runs.filter(r => now.get(r)! < want.get(r[0].net)! - 0.02).map(r => board.nets[r[0].net]))]
  for (let round = 0; round < 24; round++) {
    const was = new Map<Track, Track>(), b: Board = { ...board, tracks: board.tracks.map(t => { const r = runOf.get(t), w = r ? Math.round(now.get(r)! * 100) / 100 : 0; if (!r || w <= t.w) return t; const n = { ...t, w }; was.set(n, t); return n }) }, f = strict(b)
    const { bad } = newViolations(old, f); if (!bad.length) return { board: b, tight: tight() }
    const slim = new Set<Track[]>()
    for (const v of bad) for (const [n, t] of was) if ((!v.layer || n.layer === v.layer) && distToSegment(v.at, n.a, n.b) < n.w / 2 + 0.8) slim.add(runOf.get(t)!)
    if (!slim.size) break
    for (const r of slim) { const w = now.get(r)! * 0.85; now.set(r, w > least.get(r)! + 0.02 ? w : 0) }
  }
  // Zusammen geht es nicht auf: Netz für Netz, damit eine Engstelle nicht alle anderen schmal hält
  if (want.size > 1) { let b = board; const all: string[] = []; for (const n of want.keys()) { const r = widenTracks(b, { [board.nets[n]]: want.get(n)! }); b = r.board; all.push(...r.tight) } return { board: b, tight: all } }
  return { board, tight: [...want.keys()].map(n => board.nets[n]) }
}

export interface EasyStep { tool: 'easyeda_board'; args: Record<string, unknown> }
/** Korrektur aus der Layoutkritik (Aufrufe von BoardLab) als Aufruf für EasyEDA; undefined = dafür gibt es dort keinen */
export function stepForEasy(steps: Step[]): EasyStep | undefined {
  const args: Record<string, unknown> = {}, widths: Record<string, number> = {}, place: object[] = [], clear: string[] = [], pours: object[] = []; let route = false
  for (const s of steps) {
    const a = s.args as { items?: { refs?: string[]; x: number; y: number; rotation?: number; side?: string }[]; nets?: string[]; rules?: { nets: string[]; width?: number; pour?: string[] }[]; layer?: string; net?: string }
    if (s.tool === 'place_parts') { for (const i of a.items ?? []) { if (i.refs?.length !== 1) return undefined; place.push({ ref: i.refs[0], x: i.x, y: i.y, ...(i.rotation === undefined ? {} : { rotation: i.rotation }), ...(i.side ? { side: i.side } : {}) }) } }
    else if (s.tool === 'reroute_nets') { clear.push(...a.nets ?? []); route = true }
    else if (s.tool === 'route_all') { clear.push(...a.nets ?? []); route = true }
    else if (s.tool === 'add_pour' && a.net && a.layer) pours.push({ net: a.net, layer: a.layer })
    else if (s.tool === 'set_net_rules') {
      for (const r of a.rules ?? []) {
        if (r.width) for (const n of r.nets) widths[n] = r.width
        for (const l of r.pour ?? []) for (const n of r.nets) pours.push({ net: n, layer: l === 'top' ? 'F.Cu' : l === 'bottom' ? 'B.Cu' : l })
        // Ein Paar oder ein Strom allein hat dort keinen Aufruf: lieber kein Vorschlag als ein halber
        if (!r.width && !r.pour?.length) return undefined
      }
    }
    else return undefined
  }
  if (clear.length) args.clear = [...new Set(clear)]
  if (place.length) args.place = place
  if (pours.length) args.pours = pours
  if (route || Object.keys(widths).length) args.route = { ...(Object.keys(widths).length ? { widths } : {}), keep: true }
  return Object.keys(args).length ? { tool: 'easyeda_board', args } : undefined
}
/** Hinweise aus der Layoutkritik nennen Werkzeuge von BoardLab; hier die, mit denen es in EasyEDA geht */
export const noteForEasy = (t: string): string => t.replace(/ – vorher snapshot save(?=\.|$)/, ' – das lohnt nur, wenn Platz fehlt').replace(/ ?\((?:place_parts|auto_place)\)/g, ' (easyeda_board place)').replace(/\bplace_parts\b/g, 'easyeda_board place').replace(/\breroute_nets\b|\broute_all\b/g, 'easyeda_board route').replace(/\bcheck_layout\b|\brun_checks\b/g, 'easyeda_check').replace(/\bschematic_\w+/g, 'easyeda_schematic').replace(/\bremove_tracks\b/g, 'easyeda_board remove').replace(/\badd_track\b/g, 'easyeda_board tracks').replace(/\badd_via\b/g, 'easyeda_board vias').replace(/\bset_net_rules pour\b|\badd_pour\b/g, 'easyeda_board pours').replace(/\bset_layers\b/g, 'easyeda_board layers').replace(/\bauto_place\b/g, 'easyeda_board place')
