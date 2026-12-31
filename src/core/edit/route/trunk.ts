// Versorgung mit hohem Strom als Fläche: Verhandelt wird mit der Sollbreite, an Engstellen darf die Bahn bis TRUNK schmaler
// werden. Wo das nötig war, legt sich eine Leistungsfläche in Sollbreite um sie. Die Fläche hält den Regelabstand selbst
// ein und nutzt allen Platz; ob das Kupfer dort breit genug ist, misst die Regelprüfung (stripWidth).
import { viaOn, type Board, type Track, type Vec2, type Via, type Zone } from '../../model'
import { ipc2221Width } from '../../checks'
import { CL } from '../../clip'
import { distToSegment, padOutline, pointInPoly } from '../../geom'
import { viaCurrent } from '../../current/ampacity'
import { foil } from '../../current/barrel'
import { neckSegments } from '../../drc'
import { checkLayout } from '../copper'
import { newPour } from '../edit'
import { refillZones } from '../pour'
import { Clearance } from './clear'

/** So schmal darf eine Bahn mit größerer Sollbreite an Engstellen werden (mm, Richtwert), wenn eine Leistungsfläche dazukommt */
export const TRUNK = 1.2
const S = 1e4, D = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y)
/** Umkreis (mm), in dem Vias die beiden Lagen einer doppelt geführten Versorgung verbinden müssen (Richtwert) */
export const PLATE_REACH = 5
/** Höchstens so viele Stellen je Netz auf ein Via prüfen – feste Zahl, damit das Ergebnis nicht von der Zeit abhängt */
const PLATE_TESTS = 60000

/** Strom (A), den eine Bahn dieser Breite nach IPC-2221 bei 10 K trägt */
export function ampsOf(w: number, t: number): number { let a = 0, b = 60; for (let i = 0; i < 30; i++) { const m = (a + b) / 2; if (ipc2221Width(m, t) < w) a = m; else b = m } return a }

/** Außenkontur aller Bahnen mit r mm Rand; Löcher schließen sich, fremdes Kupfer darin spart die Füllung selbst aus */
function hullOf(ts: Track[], r: number): Vec2[][] {
  const co = new CL.ClipperOffset(2, 0.01 * S), out = new CL.Paths(), p = (v: Vec2) => ({ X: Math.round(v.x * S), Y: Math.round(v.y * S) })
  for (const t of ts) co.AddPath([p(t.a), p(t.b)], CL.JoinType.jtRound, CL.EndType.etOpenRound)
  co.Execute(out, r * S)
  return (out as { X: number; Y: number }[][]).filter(q => CL.Clipper.Orientation(q)).map(q => q.map(v => ({ x: v.X / S, y: v.Y / S })))
}
const withPours = (b: Board, net: number, layer: string, outer: Vec2[][], loose = false): Board =>
  refillZones({ ...b, pours: [...(b.pours ?? []), ...outer.map(o => ({ ...newPour(b, layer, net, o), connect: 'solid' as const, minWidth: 0.3, priority: 6, firm: true, trunk: true, ...(loose ? { removeIslands: false } : {}) }))], edited: true }).board
const better = (next: Board, b: Board) => checkLayout(next).airwires.length <= checkLayout(b).airwires.length

/**
 * Flächen um die neuen Bahnen der breiten Netze, die an Engstellen schmaler wurden: eine Sollbreite Rand nach jeder Seite, damit
 * auf der freien Seite Platz findet, was auf der anderen fehlt. Reicht das nicht, führt eine zweite Fläche auf der Gegenseite
 * mit, über Vias verbunden (plate: false lässt sie weg, für Zwischenbewertungen). Zerfiele dadurch etwas anderes, bleibt es bei der Bahn.
 */
export function addTrunks(board: Board, before: Set<Track>, width: (n: number) => number, viaOf: (n: number) => { d: number; drill: number }, plate = true): Board {
  let b = board
  const nets = [...new Set(b.tracks.filter(t => !before.has(t) && t.net > 0 && width(t.net) > TRUNK + 1e-6 && t.w < width(t.net) - 1e-6).map(t => t.net))].sort((p, q) => width(q) - width(p))
  for (const n of nets) {
    const mine = b.tracks.filter(t => t.net === n && !before.has(t) && b.copperLayers.includes(t.layer))
    for (const layer of b.copperLayers) {
      const ts = mine.filter(t => t.layer === layer); if (!ts.length) continue
      for (const r of [width(n), width(n) / 2]) { const next = withPours(b, n, layer, hullOf(ts, r)); if (better(next, b)) { b = next; break } }
    }
    if (plate && weak(b, n, width(n)).length) b = addPlate(b, n, mine, width(n), viaOf(n))
  }
  return b
}
/** Bahnen eines Netzes, an denen das Kupfer schmaler als verlangt ist (Hälse am Pad ausgenommen, wie in der Regelprüfung) */
function weak(b: Board, n: number, w: number): Track[] {
  const necks = neckSegments(b, 0, () => w)
  return b.tracks.filter((t, i) => t.net === n && !necks.has(i) && b.copperLayers.includes(t.layer) && stripWidth(b, t, w) < w - 1e-3)
}
/** dieselbe Versorgung auf der Gegenseite noch einmal führen und beide Lagen vor und hinter jeder Engstelle mit Vias verbinden */
function addPlate(b: Board, n: number, ts: Track[], w: number, via: { d: number; drill: number }): Board {
  const top = b.copperLayers[0], bot = b.copperLayers[b.copperLayers.length - 1]; if (top === bot) return b
  const cu = foil(b, top), cl = new Clearance(b), vias: Via[] = [], r4 = (v: number) => Math.round(v * 1e4) / 1e4
  // kräftige Vias zuerst, wo Platz ist
  const sizes = [{ d: 0.8, drill: 0.4 }, via, { d: 0.6, drill: 0.3 }].filter((v, i, l) => v.d <= 1 && v.d >= via.d - 1e-9 || i === l.length - 1).sort((p, q) => q.d - p.d)
  const pads = b.footprints.flatMap(f => f.pads.filter(p => p.net === n && p.type !== 'np_thru'))
  const joints = [...b.vias.filter(v => v.net === n && viaOn(v, top, b) && viaOn(v, bot, b)).map(v => ({ at: v.at, a: viaCurrent(v.drill), d: v.d })), ...pads.filter(p => p.type === 'thru').map(p => ({ at: p.at, a: 99, d: Math.max(p.size.x, p.size.y) }))]
  const smd = pads.filter(p => p.type === 'smd').map(p => padOutline(p)), onPad = (c: Vec2, r: number) => smd.some(q => pointInPoly(c.x, c.y, q) || q.some((a, i) => distToSegment(c, a, q[(i + 1) % q.length]) < r))
  const plates = (x: Board, loose = false) => { for (const l of [top, bot]) { const o = ts.filter(t => t.layer !== l); if (o.length) x = withPours(x, n, l, hullOf(o, w), loose) } return x }
  const base = weak(b, n, w).length; let tests = PLATE_TESTS, next = plates(b, true)
  for (let round = 0; round < 3; round++) {
    const own = next.zones.filter(z => z.net === n && z.filled && z.pour !== undefined && next.pours?.[z.pour]?.firm), tied = b.zones.filter(z => z.net === n && z.filled && z.pour !== undefined && b.pours?.[z.pour]?.firm)
    const inCu = (zs: Zone[], c: Vec2, l: string) => zs.some(z => z.layer === l && z.polys.some((g, i) => pointInPoly(c.x, c.y, g) && !(z.holes?.[i] ?? []).some(h => pointInPoly(c.x, c.y, h))))
    const n0 = vias.length
    for (const t of weak(next, n, w)) {
      if (t.layer !== top && t.layer !== bot) continue
      const L = Math.hypot(t.b.x - t.a.x, t.b.y - t.a.y), u = { x: (t.b.x - t.a.x) / L, y: (t.b.y - t.a.y) / L }
      // die Vias tragen nur, was auf der eigenen Lage fehlt (mit 15 % Reserve)
      const I = ampsOf(Math.min(w, (w - stripWidth(next, t)) * 1.15 + 0.1), cu)
      for (let q = 0, m = Math.max(1, Math.ceil(L / 0.5)); q <= m; q++) for (const side of [1, -1]) {
        const c = { x: t.a.x + u.x * L * q / m, y: t.a.y + u.y * L * q / m }
        let cap = 0; for (const j of joints) { const dx = j.at.x - c.x, dy = j.at.y - c.y; if (Math.hypot(dx, dy) <= PLATE_REACH && (dx * u.x + dy * u.y >= 0) === (side > 0)) cap += j.a }
        if (cap >= I) continue
        if (tests < 0) continue
        const spots: { at: Vec2; r: number }[] = [], G = 0.25, R = Math.floor((PLATE_REACH - 0.5) / G)
        for (let i = -R; i <= R; i++) for (let k = -R; k <= R; k++) { const dx = i * G, dy = k * G, r = Math.hypot(dx, dy); if (r <= R * G && (dx * u.x + dy * u.y >= 0) === (side > 0)) spots.push({ at: { x: r4(c.x + dx), y: r4(c.y + dy) }, r }) }
        // vorwärts möglichst weit weg, zurück möglichst nah: so dient jedes Via vielen Stellen
        spots.sort((p, z) => side > 0 ? z.r - p.r : p.r - z.r)
        for (const s of spots) {
          if (cap >= I || --tests < 0) break
          if (!inCu(tied, s.at, t.layer) || !inCu(own, s.at, t.layer === top ? bot : top)) continue
          const z = sizes.find(z => !joints.some(j => Math.hypot(j.at.x - s.at.x, j.at.y - s.at.y) < (j.d + z.d) / 2 + 0.2) && !onPad(s.at, z.d / 2 + 0.05) && cl.viaFree(s.at, z.d, z.drill, n)); if (!z) continue
          const v: Via = { at: s.at, d: z.d, drill: z.drill, net: n, stitch: true }, a = viaCurrent(z.drill); vias.push(v); joints.push({ at: s.at, a, d: z.d }); cl.addVia(v); cap += a
        }
      }
    }
    if (vias.length === n0) break
    next = plates({ ...b, vias: [...b.vias, ...vias], edited: true }, true)
  }
  // zum Schluss ohne Stücke, die an nichts hängen
  next = plates({ ...b, vias: [...b.vias, ...vias], edited: true })
  return vias.length && better(next, b) && weak(next, n, w).length < base ? next : b
}

/** Schnitt einer Füllung mit der Geraden c + s·v: Abschnitte [von, bis] */
function spans(zs: Zone[], c: Vec2, v: Vec2): [number, number][] {
  const out: [number, number][] = []
  for (const z of zs) z.polys.forEach((poly, k) => {
    const cut: number[] = []
    for (const loop of [poly, ...(z.holes?.[k] ?? [])]) for (let j = 0; j < loop.length; j++) {
      const a = loop[j], e = loop[(j + 1) % loop.length], p = (a.x - c.x) * -v.y + (a.y - c.y) * v.x, q = (e.x - c.x) * -v.y + (e.y - c.y) * v.x
      if ((p > 0) === (q > 0)) continue
      const f = p / (p - q); cut.push((a.x + (e.x - a.x) * f - c.x) * v.x + (a.y + (e.y - a.y) * f - c.y) * v.y)
    }
    cut.sort((p, q) => p - q); for (let i = 0; i + 1 < cut.length; i += 2) out.push([cut[i], cut[i + 1]])
  })
  return out
}

/**
 * Breite des eigenen Kupfers quer zur Bahn an der schmalsten Stelle, wo sie in einer Leistungsfläche liegt; sonst ihre eigene Breite.
 * Mit need zählt auch die Leistungsfläche der gegenüberliegenden Außenlage mit – höchstens so viel davon, wie die Vias (und
 * durchgesteckten Pads) des Netzes im Umkreis PLATE_REACH vor UND hinter der Stelle an Strom hinüber- und zurückbringen.
 */
export function stripWidth(board: Board, t: Track, need?: number): number {
  const firm = board.zones.filter(z => z.net === t.net && z.filled && z.pour !== undefined && board.pours?.[z.pour]?.firm), zs = firm.filter(z => z.layer === t.layer)
  if (!firm.length || t.m) return t.w
  const L = Math.hypot(t.b.x - t.a.x, t.b.y - t.a.y); if (L < 1e-6) return t.w
  const u = { x: (t.b.x - t.a.x) / L, y: (t.b.y - t.a.y) / L }, v = { x: -u.y, y: u.x }, n = Math.max(1, Math.ceil(L / 0.5)), cu = (l: string) => foil(board, l)
  const outer = [board.copperLayers[0], board.copperLayers[board.copperLayers.length - 1]], back = need && outer.includes(t.layer) ? firm.filter(z => z.layer !== t.layer && outer.includes(z.layer)) : []
  // je zusammenhängendem Stück der Gegenseite: nur Vias, die dieses Stück mit dem Kupfer auf der Lage der Bahn verbinden
  const has = (z: Zone, k: number, p: Vec2) => pointInPoly(p.x, p.y, z.polys[k]) && !(z.holes?.[k] ?? []).some(h => pointInPoly(p.x, p.y, h)), here = (p: Vec2) => zs.some(z => z.polys.some((_, k) => has(z, k, p)))
  const joints = back.length ? [...board.vias.filter(x => x.net === t.net && outer.every(l => viaOn(x, l, board))).map(x => ({ at: x.at, a: viaCurrent(x.drill) })), ...board.footprints.flatMap(f => f.pads.filter(p => p.net === t.net && p.type === 'thru').map(p => ({ at: p.at, a: 99 })))].filter(j => Math.min(D(j.at, t.a), D(j.at, t.b)) <= L + PLATE_REACH && (here(j.at) || distToSegment(j.at, t.a, t.b) <= t.w / 2)) : []
  const pieces = joints.length ? back.flatMap(z => z.polys.map((_, k) => ({ z: { ...z, polys: [z.polys[k]], holes: [z.holes?.[k] ?? []] } as Zone, on: joints.filter(j => has(z, k, j.at)) }))).filter(x => x.on.length) : []
  let min = Infinity
  for (let i = 0; i <= n; i++) {
    const c = { x: t.a.x + u.x * L * i / n, y: t.a.y + u.y * L * i / n }
    let w = t.w
    for (const [a, e] of spans(zs, c, v)) if (a <= 1e-6 && e >= -1e-6) w = Math.max(w, e - a)
    if (need && w < need) for (const { z, on } of pieces) {
      const wide = spans([z], c, v).reduce((m, [a, e]) => m + Math.max(0, Math.min(e, need) - Math.max(a, -need)), 0); if (wide <= 0) continue
      const side = [0, 0]; for (const j of on) { const dx = j.at.x - c.x, dy = j.at.y - c.y; if (Math.hypot(dx, dy) <= PLATE_REACH) side[dx * u.x + dy * u.y >= 0 ? 1 : 0] += j.a }
      const cap = Math.min(side[0], side[1])
      if (cap > 0) w += cap >= 99 ? wide : Math.min(wide, ipc2221Width(cap, cu(z.layer)))
    }
    min = Math.min(min, w)
  }
  return min
}
