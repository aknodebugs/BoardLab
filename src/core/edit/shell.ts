// Metallschale einer USB-Buchse: Sie liegt auf der Platine und ist mit Masse verbunden, von einer Bahn darunter trennt sie nur der Lötstopp.
// Fremde Bahnen und Vias bleiben deshalb auf dieser Seite weg; die Netze der Buchse selbst dürfen an ihre Pads.
import type { Board, Vec2 } from '../model'
import { isConnector } from '../design/place'
import { bodyBox } from './edit'

export interface ShellArea { ref: string; layer: string; poly: Vec2[]; /** Netze der Buchse */ nets: Set<number> }
const cache = new WeakMap<Board['footprints'], ShellArea[]>()
export function shellAreas(board: Board): ShellArea[] {
  const old = cache.get(board.footprints); if (old) return old
  const out: ShellArea[] = []
  for (const f of board.footprints) {
    if (!/USB/i.test(`${f.lib} ${f.props.FootprintId ?? ''}`) || /^Module:/i.test(f.lib) || !isConnector(f)) continue
    const a = Math.abs(f.rot % 90); if (a > 0.5 && a < 89.5) continue
    // Kontaktreihe: die vielen kleinen SMD-Pads, ohne die Laschen der Schale
    const row = f.pads.filter(p => p.type === 'smd' && p.net > 0 && Math.min(p.size.x, p.size.y) < 0.7); if (row.length < 4) continue
    const xs = row.map(p => p.at.x), ys = row.map(p => p.at.y), cx = xs.reduce((s, v) => s + v, 0) / xs.length, cy = ys.reduce((s, v) => s + v, 0) / ys.length
    let [x0, y0, x1, y1] = bodyBox(f); const flat = Math.max(...xs) - Math.min(...xs) > Math.max(...ys) - Math.min(...ys)
    if (flat) { if (cy < (y0 + y1) / 2) y0 = cy; else y1 = cy } else if (cx < (x0 + x1) / 2) x0 = cx; else x1 = cx
    out.push({ ref: f.ref, layer: f.side === 'bottom' ? 'B.Cu' : 'F.Cu', nets: new Set(f.pads.filter(p => p.net > 0).map(p => p.net)), poly: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }] })
  }
  cache.set(board.footprints, out)
  return out
}
