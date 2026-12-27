// Lagenwechsel einer Lastbahn: Ein einzelnes Via trägt auch mit 1,0 mm Bohrung nur gut 4 A (IPC-2221, 10 K). Wo die Bahn auf beiden Lagen breit
// genug ist, tritt an seine Stelle eine Gruppe kleinerer Vias ganz innerhalb der eigenen Bahn. Auf diesen Lagen ändern sich Abstände dadurch
// nicht; auf den übrigen Lagen und zu anderen Bohrungen wird nachgemessen.
import type { Board, Via } from '../../model'
import { netCurrents, viaCurrent } from '../../current/ampacity'
import { limitsOf, rulesOf } from '../../rules'
import { Clearance } from './clear'

const DRILLS = [0.6, 0.5, 0.4] as const
/** Restring je Seite und Steg zwischen zwei Bohrungen (mm); der Steg liegt über den 0,25 mm von JLCPCB (Fähigkeiten, Via-Loch zu Via-Loch 0,2 mm) */
const RING = 0.2, WEB = 0.45

/** Plätze für n Vias in einem Kreis mit Radius r um die Mitte (Quadratraster), oder undefined, wenn sie nicht hineinpassen */
function spots(n: number, drill: number, r: number, ring: number, web: number): [number, number][] | undefined {
  const step = drill + web, reach = r - drill / 2 - ring, all: [number, number][] = []
  if (reach <= 0) return undefined
  for (const shift of [0, step / 2]) {
    const here: [number, number][] = []
    for (let i = -4; i <= 4; i++) for (let k = -4; k <= 4; k++) { const x = i * step + shift, y = k * step + shift; if (Math.hypot(x, y) <= reach + 1e-9) here.push([x, y]) }
    if (here.length > all.length) all.splice(0, all.length, ...here)
  }
  return all.length >= n ? all.sort((a, b) => Math.hypot(...a) - Math.hypot(...b)).slice(0, n) : undefined
}

/** Ersetzt überlastete Einzelvias durch Gruppen. planes: Netze mit Flächen (dort verteilen viele Vias den Strom schon). */
export function viaClusters(board: Board, planes: ReadonlySet<number>): Board {
  const cur = netCurrents(board), vias: Via[] = [], cl = new Clearance(board, true)
  // eigene Regeln der Platine können mehr verlangen als die üblichen Maße
  const fab = limitsOf(rulesOf(board), board), ring = Math.max(RING, fab.viaRing), web = Math.max(WEB, fab.holeToHoleVia)
  let hit = false
  for (const v of board.vias) {
    const amps = cur.get(v.net)?.current ?? 0
    const near = board.vias.some(o => o !== v && o.net === v.net && Math.hypot(o.at.x - v.at.x, o.at.y - v.at.y) < 3)
    if (!amps || planes.has(v.net) || v.span || near || viaCurrent(v.drill) >= amps) { vias.push(v); continue }
    // breiteste Bahn je Lage, die an diesem Via endet: ihr rundes Ende ist der Platz für die Gruppe
    const wide = new Map<string, number>()
    for (const t of board.tracks) if (t.net === v.net && [t.a, t.b].some(p => Math.hypot(p.x - v.at.x, p.y - v.at.y) < 0.02)) wide.set(t.layer, Math.max(wide.get(t.layer) ?? 0, t.w))
    const r = wide.size >= 2 ? Math.min(...wide.values()) / 2 : 0
    cl.removeVia(v)
    const fit = DRILLS.map(d => spots(Math.ceil(amps / viaCurrent(d) - 1e-9), d, r, ring, web)?.map(([x, y]): Via => ({ ...v, at: { x: Math.round((v.at.x + x) * 1e4) / 1e4, y: Math.round((v.at.y + y) * 1e4) / 1e4 }, d: Math.round((d + 2 * ring) * 100) / 100, drill: d }))).find(l => l?.every(x => cl.viaFree(x.at, x.d, x.drill, x.net)))
    if (!fit) { cl.addVia(v); vias.push(v); continue }
    hit = true
    for (const x of fit) { vias.push(x); cl.addVia(x) }
  }
  return hit ? { ...board, vias, edited: true } : board
}
