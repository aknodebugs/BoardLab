// Lastpfade zur Fläche: Transistor, Diode, Spule oder SMD-Klemme an einem Netz mit hohem Strom bekommt an ihrem Flächen-Pad so
// viele Vias, wie der Strom verlangt – ein einzelnes 0,3-mm-Via trägt nur rund 1 A (IPC-2221, 10 K).
import { drawAmps, loadPaths, type LoadPath } from '../../current/loadPath'
import type { Board, Pad, Track, Vec2, Via } from '../../model'
import { netCurrents, viaCurrent } from '../../current/ampacity'
import { foil } from '../../current/barrel'
import { ipc2221Current } from '../../checks'
import { checkLayout } from '../copper'
import { pointInPoly } from '../../geom'
import { padRoles } from '../../review/voltages'
import { refillZones } from '../pour'
import { Clearance } from './clear'
import { ampsOf } from './trunk'

const LOAD = /^(Q|D|L|F|J)\d/i, MAX = 4, r4 = (v: number) => Math.round(v * 1e4) / 1e4

export function loadVias(board: Board, planes: Set<number>, width: (n: number) => number, via: { d: number; drill: number }): Board {
  const cur = netCurrents(board), one = viaCurrent(via.drill), t = foil(board, board.copperLayers[0]), cl = new Clearance(board), tracks: Track[] = [], vias: Via[] = []
  // ohne Stromangabe zählt die verlangte Breite, ab 0,8 mm als Lastpfad (Richtwert)
  const amps = (n: number) => cur.get(n)?.current ?? (width(n) >= 0.8 ? ampsOf(width(n), t) : 0)
  for (const f of board.footprints) if (LOAD.test(f.ref) && f.pads.length <= 8) {
    const I = Math.max(0, ...f.pads.filter(p => p.net > 0 && !planes.has(p.net)).map(p => amps(p.net))), need = Math.min(MAX, Math.ceil(I / one))
    if (need < 2) continue
    for (const p of f.pads) {
      if (p.type !== 'smd' || !planes.has(p.net) || Math.abs(p.rot % 90) > 0.1) continue
      const layer = p.layers.find(l => board.copperLayers.includes(l)); if (!layer) continue
      const turn = Math.abs(p.rot % 180) > 45, hx = (turn ? p.size.y : p.size.x) / 2, hy = (turn ? p.size.x : p.size.y) / 2, near = (v: Via) => v.net === p.net && Math.abs(v.at.x - p.at.x) < hx + 1.2 && Math.abs(v.at.y - p.at.y) < hy + 1.2
      let have = board.vias.filter(near).length
      const out = via.d / 2 + 0.15, step = via.d + 0.2, spots: { from: Vec2; at: Vec2 }[] = []
      for (const row of [0, 1]) for (const [ux, uy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const half = ux ? hy : hx, deep = (ux ? hx : hy) + out + row * step, n = Math.floor(Math.max(0, half - 0.1) / step)
        for (let k = -n; k <= n; k++) spots.push({ from: { x: r4(p.at.x + uy * k * step), y: r4(p.at.y + ux * k * step) }, at: { x: r4(p.at.x + ux * deep + uy * k * step), y: r4(p.at.y + uy * deep + ux * k * step) } })
      }
      for (const s of spots) {
        if (have >= need) break
        if (!cl.viaFree(s.at, via.d, via.drill, p.net)) continue
        const w = cl.widest(layer, s.from, s.at, [1, 0.6, 0.4].filter(x => x <= 2 * Math.min(hx, hy) + 1e-9), p.net); if (!w) continue
        const v: Via = { at: s.at, d: via.d, drill: via.drill, net: p.net }, tr: Track = { layer, a: s.from, b: s.at, w, net: p.net }
        vias.push(v); tracks.push(tr); cl.addVia(v); cl.addTrack(tr); have++
      }
    }
  }
  if (!vias.length) return board
  const b = refillZones({ ...board, tracks: [...board.tracks, ...tracks], vias: [...board.vias, ...vias], edited: true }).board
  return checkLayout(b).airwires.length > checkLayout(board).airwires.length ? board : b
}

/**
 * Pads von Steckern und Leistungsteilen, deren Strom die Stege der Wärmefalle nicht tragen, voll an die Flächen
 * anbinden (Einspeisung, Motoranschluss, Masse zurück). Alle anderen behalten die Stege – sie löten sich leichter.
 */
export function solidLoads(board: Board, width: (n: number) => number): Board {
  const load = spokeLoads(board, width); if (!load.some(x => x.amps > x.carry)) return board
  const solid = new Set(load.filter(x => x.amps > x.carry).map(x => x.pad))
  return refillZones({ ...board, footprints: board.footprints.map(f => f.pads.some(p => solid.has(p)) ? { ...f, pads: f.pads.map(p => solid.has(p) ? { ...p, join: { ...p.join, how: 'solid' as const } } : p) } : f), edited: true }).board
}

export interface SpokeLoad { ref: string; pad: Pad; /** Strom durch das Pad und was die Stege nach IPC-2221 (10 K) tragen, A */ amps: number; carry: number; /** Stege über alle Lagen und ihre Breite, mm */ n: number; w: number }
/**
 * Pads mit Wärmestegen, durch die Laststrom fließt. filled: nur Stege zählen, die in der gefüllten Fläche wirklich da sind;
 * sonst vier je Lage. Ohne width zählen nur Netze mit Stromangabe. Ein Pad ohne eigene Stromangabe (Masse) führt, was die
 * übrigen Pads des Teils führen.
 */
export function spokeLoads(board: Board, width?: (n: number) => number, filled = false): SpokeLoad[] {
  const pours = (board.pours ?? []).map((p, i) => ({ p, i })).filter(({ p }) => !p.firm && p.net > 0 && board.copperLayers.includes(p.layer)); if (!pours.length) return []
  const cur = netCurrents(board), cu = (l: string) => foil(board, l), outer = [board.copperLayers[0], board.copperLayers[board.copperLayers.length - 1]]
  const amps = (n: number) => cur.get(n)?.current ?? (width && width(n) >= 0.8 ? ampsOf(width(n), cu(outer[0])) : 0), out: SpokeLoad[] = []
  const paths = filled && cur.size ? loadPaths(board, new Set(cur.keys())) : new Map<number, LoadPath>()
  for (const f of board.footprints) {
    if (!LOAD.test(f.ref) || f.pads.length > 8) continue
    // Schutzdiode, Anzeige, Fühler: hängt am Netz, führt den Strom aber nicht
    const on = f.pads.filter(p => paths.get(p.net)); if (on.length && on.every(p => !paths.get(p.net)!.pads.has(`${f.ref}.${p.num}`))) continue
    // Teil mit nur zwei Netzen (Klemme, Diode, Spule): Durch beide fließt derselbe Strom, höchstens der kleinere der beiden
    const known = [...new Set(f.pads.map(p => p.net))].filter(n => n > 0), a = known.map(amps).filter(x => x > 0); if (!a.length) continue
    // Mehr, als das Teil und die Bauteile dahinter nachweislich führen, fließt auch dann nicht, wenn sein anderes Netz einen großen Strom hat
    const roles = padRoles(board, f), most = known.length === 2 && f.pads.some(p => cur.has(p.net)) ? Math.min(...known.map(n => Math.max(...f.pads.filter(p => p.net === n).map(p => drawAmps(board, f, roles, p, false))))) : Infinity
    const all = Math.min(most, known.length === 2 ? Math.min(...a) : Math.max(...a))
    for (const p of f.pads) {
      if (p.net <= 0 || p.type === 'np_thru' || paths.get(p.net) && !paths.get(p.net)!.pads.has(`${f.ref}.${p.num}`)) continue
      let carry = 0, n = 0, w = 0, solid = false
      for (const { p: q, i } of pours) {
        if (q.net !== p.net || !p.layers.includes(q.layer)) continue
        const how = p.join?.how ?? (p.drill ? q.connect : q.connectSmd ?? q.connect); if (how === 'none') continue
        if (how === 'solid' || (!p.join?.how && q.solidDrill && p.drill && p.drill.d >= q.solidDrill - 1e-6)) { solid = true; break }
        const gap = p.join?.gap ?? q.thermalGap, sw = p.join?.width ?? q.spokeWidth, zs = filled ? board.zones.filter(z => z.pour === i && z.filled) : []
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const a = p.rot * Math.PI / 180, r = (dx ? p.size.x : p.size.y) / 2 + gap / 2, c = [1, -1].map(s => ({ x: p.at.x + s * dx * r, y: p.at.y + s * dy * r }))[0], v = { x: c.x - p.at.x, y: c.y - p.at.y }
          const at = { x: p.at.x + v.x * Math.cos(a) + v.y * Math.sin(a), y: p.at.y - v.x * Math.sin(a) + v.y * Math.cos(a) }
          if (filled && !zs.some(z => z.polys.some((g, k) => pointInPoly(at.x, at.y, g) && !(z.holes?.[k] ?? []).some(h => pointInPoly(at.x, at.y, h))))) continue
          const b = Math.min(sw, dx ? p.size.y : p.size.x); n++; w = Math.max(w, b); carry += ipc2221Current(b, cu(q.layer), 10, outer.includes(q.layer))
        }
      }
      // Bahnen am Pad führen den Strom ebenfalls
      if (filled) for (const t of board.tracks) if (t.net === p.net && p.layers.includes(t.layer) && [t.a, t.b].some(q => Math.hypot(q.x - p.at.x, q.y - p.at.y) < Math.max(p.size.x, p.size.y) / 2)) carry += ipc2221Current(t.w, cu(t.layer), 10, outer.includes(t.layer))
      if (!solid && n) out.push({ ref: f.ref, pad: p, amps: (amps(p.net) ? Math.min(amps(p.net), all) : all) / f.pads.filter(q => q.net === p.net).length, carry, n, w })
    }
  }
  return out
}
