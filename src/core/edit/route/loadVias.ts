// Lastpfade zur Fläche: Transistor, Diode, Spule oder SMD-Klemme an einem Netz mit hohem Strom bekommt an ihrem Flächen-Pad so
// viele Vias, wie der Strom verlangt – ein einzelnes 0,3-mm-Via trägt nur rund 1 A (IPC-2221, 10 K).
import type { Board, Track, Vec2, Via } from '../../model'
import { ipc2221Width } from '../../checks'
import { netCurrents, viaCurrent } from '../../current/ampacity'
import { checkLayout } from '../copper'
import { refillZones } from '../pour'
import { Clearance } from './clear'

const LOAD = /^(Q|D|L|F|J)\d/i, MAX = 4, r4 = (v: number) => Math.round(v * 1e4) / 1e4
/** Strom (A), den eine Bahn dieser Breite nach IPC-2221 bei 10 K trägt */
function ampsOf(w: number, t: number): number { let a = 0, b = 60; for (let i = 0; i < 30; i++) { const m = (a + b) / 2; if (ipc2221Width(m, t) < w) a = m; else b = m } return a }

export function loadVias(board: Board, planes: Set<number>, width: (n: number) => number, via: { d: number; drill: number }): Board {
  const cur = netCurrents(board), one = viaCurrent(via.drill), t = board.copperThickness?.[board.copperLayers[0]] ?? 0.035, cl = new Clearance(board), tracks: Track[] = [], vias: Via[] = []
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
