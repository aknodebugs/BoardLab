// Aufräumen nach der Zellensuche: Bahnenden genau auf die Pad-Mitte, lose Enden weg, Breiten vereinheitlichen.
// Verschoben wird nur quer zur Bahn und nur, wenn alles danach den verlangten Abstand hält (Clearance).
import { viaOn, type Board, type Pad, type Track, type Vec2, type Via } from '../../model'
import { corner45 } from '../edit'
import { distToSegment, padOutline, pointInPoly } from '../../geom'
import { rulesOf } from '../../rules'
import { Clearance, onSeg } from './clear'

const r4 = (v: number) => Math.round(v * 1e4) / 1e4
const eq = (a: Vec2, b: Vec2, t = 1e-4) => Math.abs(a.x - b.x) < t && Math.abs(a.y - b.y) < t
const D = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y)
/** Schnittpunkt der Geraden durch p (Richtung u) und q (Richtung v); null, wenn fast parallel */
function cross(p: Vec2, u: Vec2, q: Vec2, v: Vec2): Vec2 | null {
  const k = u.x * v.y - u.y * v.x; if (Math.abs(k) < 1e-6) return null
  const t = ((q.x - p.x) * v.y - (q.y - p.y) * v.x) / k
  return { x: r4(p.x + u.x * t), y: r4(p.y + u.y * t) }
}
const dir = (a: Vec2, b: Vec2): Vec2 => { const l = D(a, b) || 1; const s = (v: number) => Math.abs(v) < 1e-9 ? 0 : v; return { x: s((b.x - a.x) / l), y: s((b.y - a.y) / l) } }

/** Enden neuer Bahnen von der Zellenmitte auf die Pad-Mitte ziehen. `fresh`: Bahnen, die geändert werden dürfen. */
export function alignPads(board: Board, fresh: Set<Track>, tol: number): { board: Board; fresh: Set<Track> } {
  const cl = new Clearance(board), minW = rulesOf(board).trackWidth, byNet = new Map<number, Track[]>(), vias = new Map<number, Via[]>(), old = [...fresh]
  for (const t of board.tracks) { const l = byNet.get(t.net); if (l) l.push(t); else byNet.set(t.net, [t]) }
  for (const v of board.vias) { const l = vias.get(v.net); if (l) l.push(v); else vias.set(v.net, [v]) }
  const now = new Map<Track, Track>(old.map(t => [t, t])), moved = new Map<Via, Via>(), extra: Track[] = []
  const live = new Map<number, Track[]>(); for (const t of old) { const l = live.get(t.net); if (l) l.push(t); else live.set(t.net, [t]) }
  const pads: { p: Pad; ls: string[] }[] = board.footprints.flatMap(f => f.pads.filter(p => p.type !== 'np_thru' && live.has(p.net)).map(p => ({ p, ls: p.type === 'thru' ? board.copperLayers : p.layers })))
  for (const { p, ls } of pads) for (const o of live.get(p.net)!) {
    const t = now.get(o)!; if (!ls.includes(t.layer)) continue
    for (const end of ['a', 'b'] as const) {
      const cur = now.get(o)!, e = cur[end], f = cur[end === 'a' ? 'b' : 'a']
      if (eq(e, p.at, 1e-6) || Math.abs(e.x - p.at.x) > tol || Math.abs(e.y - p.at.y) > tol) continue
      const u = dir(e, f), set = (x: Track, ne: Vec2, nf: Vec2): Track => end === 'a' ? { ...x, a: ne, b: nf } : { ...x, a: nf, b: ne }
      const off = Math.abs((p.at.x - e.x) * u.y - (p.at.y - e.y) * u.x), at = { x: p.at.x, y: p.at.y }
      if (off < 1e-6) { const n = set(cur, at, f); cl.removeTrack(cur); cl.addTrack(n); now.set(o, n); continue }
      // was hängt am anderen Ende, was unterwegs?
      const mine = live.get(p.net)!, fixed = (byNet.get(p.net) ?? []).filter(x => !fresh.has(x))
      const atF = mine.filter(x => x !== o && (eq(now.get(x)!.a, f) || eq(now.get(x)!.b, f))), via = (vias.get(p.net) ?? []).map(v => moved.get(v) ?? v).find(v => eq(v.at, f)), orig = via && (vias.get(p.net) ?? []).find(v => (moved.get(v) ?? v) === via)
      const branch = mine.filter(x => { if (x === o || atF.includes(x)) return false; const c = now.get(x)!; return c.layer === cur.layer && [c.a, c.b].some(q => !eq(q, e, tol) && onSeg(q, e, f)) })
      const onPad = pads.some(q => q.p !== p && q.p.net === p.net && q.ls.includes(cur.layer) && pointInPoly(f.x, f.y, padOutline(q.p)))
      const busy = fixed.some(x => x.layer === cur.layer && [x.a, x.b].some(q => distToSegment(q, e, f) < 0.01)) || pads.some(q => q.p !== p && q.p.net === p.net && eq(q.p.at, f, 1e-6)) || (via && !orig)
        // ein Via zieht alles mit, was daran hängt: Eine feste Bahn auf einer anderen Lage bliebe sonst im Leeren zurück
        || (via && fixed.some(x => x.m ? [x.a, x.b].some(q => D(q, f) < 0.01) : distToSegment(f, x.a, x.b) < 0.01))
      let done = false
      if (!busy && !branch.length && !onPad && atF.length === 1) {
        const K = atF[0], k = now.get(K)!, far = eq(k.a, f) ? k.b : k.a, v = dir(f, far), nf = cross(at, u, f, v)
        const okPads = !pads.some(q => q.p.net === p.net && eq(q.p.at, far, 1e-6)) || nf
        if (nf && okPads && D(nf, f) < 4 * tol) {
          const ds = dir(nf, far), dt = dir(at, nf), n1 = set(cur, at, nf), n2 = eq(k.a, f) ? { ...k, a: nf } : { ...k, b: nf }
          // Zweige auf dem Nachbarstück bleiben auf derselben Geraden; nur wenn sie jenseits des neuen Knicks lägen, geht es nicht
          const lost = mine.some(x => x !== o && x !== K && [now.get(x)!.a, now.get(x)!.b].some(q => now.get(x)!.layer === k.layer && onSeg(q, f, far) && !onSeg(q, nf, far, 2e-3)))
          if (!lost && ds.x * v.x + ds.y * v.y > 0.99 && dt.x * u.x + dt.y * u.y > 0.99 && D(nf, far) > 0.02) {
            cl.removeTrack(cur); cl.removeTrack(k)
            const nv = via ? { ...via, at: nf } : null; if (via) cl.removeVia(via)
            if (cl.free(n1.layer, n1.a, n1.b, n1.w, n1.net) && cl.free(n2.layer, n2.a, n2.b, n2.w, n2.net) && (!nv || cl.viaFree(nv.at, nv.d, nv.drill, nv.net))) { cl.addTrack(n1); cl.addTrack(n2); now.set(o, n1); now.set(K, n2); if (nv) { cl.addVia(nv); moved.set(orig!, nv) } done = true }
            else { cl.addTrack(cur); cl.addTrack(k); if (via) cl.addVia(via) }
          }
        }
      }
      // sonst ein kurzes Stück im Pad: von außen unsichtbar, die Bahn endet genau in der Mitte
      if (!done && !extra.some(x => x.net === p.net && x.layer === cur.layer && eq(x.b, at) && eq(x.a, e))) {
        const c = corner45(e, at, true), q = [e, { x: r4(c.x), y: r4(c.y) }, at].filter((z, i, l) => !i || !eq(z, l[i - 1], 1e-5))
        for (let i = 1; i < q.length; i++) extra.push({ layer: cur.layer, a: q[i - 1], b: q[i], w: Math.min(cur.w, Math.max(minW, Math.min(p.size.x, p.size.y) - 2 * Math.max(Math.abs(e.x - at.x), Math.abs(e.y - at.y)))), net: p.net })
      }
    }
  }
  const nf = new Set<Track>([...now.values(), ...extra].filter(t => !eq(t.a, t.b, 1e-6)))
  return { board: { ...board, tracks: [...board.tracks.filter(t => !fresh.has(t)), ...nf], vias: board.vias.map(v => moved.get(v) ?? v), edited: true }, fresh: nf }
}

/** Lose Bahnenden (kein Pad, Via, Bahn, Fläche des eigenen Netzes) samt der Kette dahinter entfernen; Vias, an denen nichts mehr hängt, ebenso. */
export function pruneLoose(board: Board, nets?: Set<number>): Board {
  const zones = board.zones.filter(z => z.filled && z.net > 0), pads = new Map<number, { poly: Vec2[]; ls: string[] }[]>()
  for (const f of board.footprints) for (const p of f.pads) if (p.net > 0 && p.type !== 'np_thru') { const e = { poly: padOutline(p), ls: p.type === 'thru' ? board.copperLayers : p.layers }, l = pads.get(p.net); if (l) l.push(e); else pads.set(p.net, [e]) }
  const hit = (poly: Vec2[], p: Vec2, r: number) => pointInPoly(p.x, p.y, poly) || poly.some((q, i) => distToSegment(p, q, poly[(i + 1) % poly.length]) <= r)
  let tracks = board.tracks, vias = board.vias, changed = false
  const flat = new Set((board.pours ?? []).map(p => p.net))
  for (let guard = 0; guard < 50; guard++) {
    const by = new Map<number, Track[]>(); for (const t of tracks) if (t.net > 0 && board.copperLayers.includes(t.layer)) { const l = by.get(t.net); if (l) l.push(t); else by.set(t.net, [t]) }
    const vb = new Map<number, Via[]>(); for (const v of vias) { const l = vb.get(v.net); if (l) l.push(v); else vb.set(v.net, [v]) }
    const dead = new Set<Track>()
    for (const [n, ts] of by) {
      if (nets && !nets.has(n)) continue
      for (const t of ts) if (!t.m) for (const p of [t.a, t.b]) {
        if ((pads.get(n) ?? []).some(x => x.ls.includes(t.layer) && hit(x.poly, p, t.w / 2)) || (vb.get(n) ?? []).some(v => viaOn(v, t.layer, board) && D(v.at, p) <= (v.d + t.w) / 2)) continue
        if (ts.some(o => o !== t && !dead.has(o) && o.layer === t.layer && (o.m ? D(o.a, p) < o.w || D(o.b, p) < o.w : distToSegment(p, o.a, o.b) <= (o.w + t.w) / 2 - 1e-3))) continue
        if (zones.some(z => z.net === n && z.layer === t.layer && z.polys.some((q, i) => pointInPoly(p.x, p.y, q) && !(z.holes?.[i] ?? []).some(h => pointInPoly(p.x, p.y, h))))) continue
        dead.add(t); break
      }
    }
    const lone = new Set<Via>()
    if (!dead.size) for (const [n, vs] of vb) if (n > 0 && !flat.has(n) && (!nets || nets.has(n))) for (const v of vs) {
      if (v.stitch) continue
      const on = new Set((by.get(n) ?? []).filter(t => t.m || distToSegment(v.at, t.a, t.b) <= (v.d + t.w) / 2 - 1e-3).map(t => t.layer))
      for (const x of pads.get(n) ?? []) if (hit(x.poly, v.at, v.d / 2)) x.ls.forEach(l => on.add(l))
      if ([...on].filter(l => board.copperLayers.includes(l) && viaOn(v, l, board)).length < 2 && !zones.some(z => z.net === n)) lone.add(v)
    }
    if (!dead.size && !lone.size) break
    changed = true; tracks = tracks.filter(t => !dead.has(t)); vias = vias.filter(v => !lone.has(v))
  }
  return changed ? { ...board, tracks, vias, edited: true } : board
}

/**
 * Breiten nach dem Verlegen: Stücke unter der Regelbreite so breit wie möglich; Signalnetze als Ganzes auf die nächste Breite
 * aus `steps`, wenn jedes ihrer Stücke sie samt etwas Luft verträgt – ein Netz wechselt nicht grundlos die Breite.
 */
export function evenWidths(board: Board, fresh: Set<Track>, rule: (n: number) => number, steps: number[], extra = 0.02): Board {
  const cl = new Clearance(board), by = new Map<number, Track[]>(), rep = new Map<Track, Track>()
  for (const t of fresh) { const l = by.get(t.net); if (l) l.push(t); else by.set(t.net, [t]) }
  const swap = (t: Track, w: number) => { const n = { ...t, w }; cl.removeTrack(t); cl.addTrack(n); rep.set(t, n) }
  for (const [n, ts] of by) {
    const R = rule(n)
    for (const t of ts) if (t.w < R - 1e-6) { const w = cl.widest(t.layer, t.a, t.b, [R, 0.4, 0.3, 0.25, 0.2].filter(x => x <= R && x > t.w + 1e-6), n); if (w) swap(t, w) }
    if (steps.length && ts.every(t => t.w <= R + 1e-6)) for (const w of steps) {
      if (w <= R + 1e-6) break
      const big = ts.filter(t => D(t.a, t.b) > 0.12)
      if (big.every(t => cl.free(t.layer, t.a, t.b, w + 2 * extra, n))) { for (const t of ts) swap(rep.get(t) ?? t, w); break }
    }
  }
  const last = (t: Track): Track => { const n = rep.get(t); return n ? last(n) : t }
  return rep.size ? { ...board, tracks: board.tracks.map(last), edited: true } : board
}

/** Breiten für Versorgungsbahnen, wo Platz ist (mm, Richtwerte), und Mindestlänge des Stücks: kurze Knicke bleiben, wie sie sind */
const RAIL_STEPS = [1, 0.8], RAIL_MIN = 2
/** Lange Stücke der Versorgung verbreitern, wenn danach noch etwas Luft bleibt – senkt den Spannungsabfall, ohne Wege zu ändern */
export function wideRails(board: Board, fresh: Set<Track>): Board {
  const cl = new Clearance(board), rep = new Map<Track, Track>()
  for (const t of fresh) {
    if (t.m || t.w < 0.45 || D(t.a, t.b) < RAIL_MIN) continue
    const w = cl.widest(t.layer, t.a, t.b, RAIL_STEPS.filter(x => x > t.w + 1e-6).map(x => x + 0.1), t.net); if (!w) continue
    const n = { ...t, w: Math.round((w - 0.1) * 1e4) / 1e4 }; cl.removeTrack(t); cl.addTrack(n); rep.set(t, n)
  }
  return rep.size ? { ...board, tracks: board.tracks.map(t => rep.get(t) ?? t), edited: true } : board
}

/** Neue Bahnen und Vias, die den Abstand verletzen, wieder entfernen (offen statt Fehler), Vias auch zu nah an einer Bohrung oder in einem Sperrbereich. Grenze wie die Regelprüfung: 2 µm. */
export function dropBad(board: Board, tracks: Set<Track>, vias: Set<Via>): { board: Board; nets: number[] } {
  const cl = new Clearance(board, true), bad = new Set<Track>(), badV = new Set<Via>(), nets = new Set<number>()
  for (const t of tracks) if (cl.slack(1 << board.copperLayers.indexOf(t.layer), t.a, t.b, t.w, t.net, 0.01) < -0.0018) { bad.add(t); nets.add(t.net); cl.removeTrack(t) }
  for (const v of vias) if (cl.viaSlack(v, 0.0018) < -0.0018) { badV.add(v); nets.add(v.net); cl.removeVia(v) }
  return bad.size || badV.size ? { board: { ...board, tracks: board.tracks.filter(t => !bad.has(t)), vias: board.vias.filter(v => !badV.has(v)), edited: true }, nets: [...nets] } : { board, nets: [] }
}

/** Kühlpads (ab 2 × 2 mm) von Flächennetzen ohne eigene Vias: Raster aus Standard-Vias, mindestens 1,2 mm Abstand (Richtwert), zur Fläche der anderen Lage */
export function coolVias(board: Board, nets: number[], via: { d: number; drill: number }): Board {
  const cl = new Clearance(board), add: Via[] = [], pitch = Math.max(1.2, via.d + 0.4)
  if (via.drill > 0.5) return board   // größere Bohrungen saugen das Lot ab
  for (const f of board.footprints) for (const p of f.pads) {
    if (p.type !== 'smd' || !nets.includes(p.net) || Math.min(p.size.x, p.size.y) < 2 || f.pads.length < 5 || Math.abs(p.rot % 90) > 0.1) continue
    const r = Math.max(p.size.x, p.size.y) / 2, near = (q: Vec2) => Math.abs(q.x - p.at.x) < r && Math.abs(q.y - p.at.y) < r
    if (board.vias.some(v => v.net === p.net && near(v.at)) || f.pads.some(q => q !== p && q.net === p.net && q.type === 'thru' && near(q.at))) continue
    const turn = Math.abs(p.rot % 180) > 45, w = turn ? p.size.y : p.size.x, h = turn ? p.size.x : p.size.y, nx = Math.max(1, Math.floor((w - via.d - 0.2) / pitch) + 1), ny = Math.max(1, Math.floor((h - via.d - 0.2) / pitch) + 1)
    for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
      const v: Via = { at: { x: r4(p.at.x + (i - (nx - 1) / 2) * pitch), y: r4(p.at.y + (j - (ny - 1) / 2) * pitch) }, d: via.d, drill: via.drill, net: p.net }
      if (cl.viaFree(v.at, v.d, v.drill, v.net)) { add.push(v); cl.addVia(v) }
    }
  }
  return add.length ? { ...board, vias: [...board.vias, ...add], edited: true } : board
}
