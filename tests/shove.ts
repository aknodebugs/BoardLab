// Push-and-Shove beim Verlegen:  npx tsx tests/shove.ts
import { importBoard } from '../src/core/importBoard'
import { shoveRoute, walkAround, octHull } from '../src/core/edit/shove'
import { checkLayout } from '../src/core/edit/copper'
import type { Board } from '../src/core/model'
import { rulesOf } from '../src/core/rules'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }

/** Platine 60 × 40 mm; Bahnen als [netz, x1, y1, x2, y2]; Pads an den Bahnenden, damit die Züge fest verankert sind. */
function board(tracks: number[][], extraPads: [number, number, number][] = []): Board {
  const pad = (net: number, x: number, y: number, i: number) => `(footprint "T:P" (layer "F.Cu") (at ${x} ${y}) (property "Reference" "P${i}") (property "Value" "x") (attr smd)
    (pad "1" smd circle (at 0 0) (size 1 1) (layers "F.Cu") (net ${net} "N${net}")))`
  let i = 0
  // Polylinie [netz, x1, y1, x2, y2, …]: Pads nur am Anfang und Ende
  const pads = [...tracks.flatMap(([n, ...c]) => [pad(n, c[0], c[1], i++), pad(n, c[c.length - 2], c[c.length - 1], i++)]), ...extraPads.map(([n, x, y]) => pad(n, x, y, i++))]
  const segs = tracks.flatMap(([n, ...c]) => c.slice(0, -2).filter((_, k) => k % 2 === 0).map((_, k) => `(segment (start ${c[2 * k]} ${c[2 * k + 1]}) (end ${c[2 * k + 2]} ${c[2 * k + 3]}) (width 0.25) (layer "F.Cu") (net ${n}))`))
  const nets = [0, 1, 2, 3, 4].map(n => `(net ${n} "${n ? 'N' + n : ''}")`).join(' ')
  return importBoard('s.kicad_pcb', new TextEncoder().encode(`(kicad_pcb (version 20221018) (generator test) (general (thickness 1.6)) (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (44 "Edge.Cuts" user))
  ${nets} ${pads.join('\n')} ${segs.join('\n')}
  (gr_rect (start 0 0) (end 60 40) (stroke (width 0.1) (type default)) (fill none) (layer "Edge.Cuts")))`))
}
const clean = (b: Board) => checkLayout(b, rulesOf(b).clearance).clashes.length === 0
const angles45 = (b: Board) => b.tracks.every(t => { const a = Math.atan2(t.b.y - t.a.y, t.b.x - t.a.x) * 180 / Math.PI; return Math.abs(((a % 45) + 45) % 45) < 0.01 || Math.abs((((a % 45) + 45) % 45) - 45) < 0.01 })

console.log('Grundlagen')
{
  const H = octHull({ x: 0, y: 0 }, { x: 10, y: 0 }, 1)
  ok(H.length === 8 && H.every(p => Math.abs(p.y) <= 1.0001 + 0.42), `Achteck-Schlauch hat 8 Ecken (${H.length})`)
  const P = walkAround([{ x: -5, y: 0.5 }, { x: 15, y: 0.5 }], H)!
  ok(!!P && P.every(p => p.y >= 0.5 - 1e-9) && Math.max(...P.map(p => p.y)) > 0.999, 'Polylinie läuft oberhalb um den Schlauch')
}

console.log('Eine Bahn wird geschoben')
{
  // N2 läuft waagerecht bei y = 20 von x = 5 bis 55; neue N1-Bahn knapp darunter bei y = 20.3 von x = 20 bis 40
  const b = board([[2, 5, 20, 55, 20]], [[1, 20, 25], [1, 40, 25]])
  const r = shoveRoute(b, { layer: 'F.Cu', net: 1, w: 0.25, pts: [{ x: 20, y: 20.3 }, { x: 40, y: 20.3 }] })
  ok(r.ok && r.removed.length === 1 && r.added.length >= 3, `geschoben: ${r.removed.length} alt → ${r.added.length} neu ${r.why ?? ''}`)
  const nb = { ...r.board, tracks: [...r.board.tracks, { layer: 'F.Cu', a: { x: 20, y: 20.3 }, b: { x: 40, y: 20.3 }, w: 0.25, net: 1 }] }
  ok(clean(nb), 'danach keine Abstandsverletzung')
  ok(angles45(nb), 'alles bleibt bei 0°/45°/90°')
  const minY = Math.min(...r.added.map(t => Math.min(t.a.y, t.b.y)))
  ok(minY < 20 && minY > 19, `N2 weicht nach oben aus (y = ${minY.toFixed(3)}), nicht über die neue Bahn hinweg`)
  ok(r.added.some(t => t.a.x === 5 || t.b.x === 5) && r.added.some(t => t.a.x === 55 || t.b.x === 55), 'Enden bleiben an ihren Pads')
}

console.log('Kaskade')
{
  const b = board([[2, 5, 20, 55, 20], [3, 8, 15.6, 12, 19.6, 48, 19.6, 52, 15.6]], [[1, 20, 25], [1, 40, 25]])
  const r = shoveRoute(b, { layer: 'F.Cu', net: 1, w: 0.25, pts: [{ x: 20, y: 20.3 }, { x: 40, y: 20.3 }] })
  const nb = { ...r.board, tracks: [...r.board.tracks, { layer: 'F.Cu', a: { x: 20, y: 20.3 }, b: { x: 40, y: 20.3 }, w: 0.25, net: 1 }] }
  ok(r.ok && new Set(r.removed.map(t => t.net)).size === 2 && clean(nb) && angles45(nb), `zwei Bahnen hintereinander geschoben (${new Set(r.removed.map(t => t.net)).size}) ${r.why ?? ''}`)
}

console.log('Grenzen')
{
  const b = board([[2, 5, 20, 55, 20]], [[1, 30, 10], [1, 30, 30]])
  const cross = shoveRoute(b, { layer: 'F.Cu', net: 1, w: 0.25, pts: [{ x: 30, y: 10 }, { x: 30, y: 30 }] })
  ok(!cross.ok && cross.board === b, 'kreuzende Bahn lässt sich nicht wegschieben: abgelehnt, Platine unverändert – ' + cross.why)
  const blocked = board([[2, 5, 20, 55, 20]], [[4, 30, 19.5], [1, 20, 25], [1, 40, 25]])
  const r = shoveRoute(blocked, { layer: 'F.Cu', net: 1, w: 0.25, pts: [{ x: 20, y: 20.3 }, { x: 40, y: 20.3 }] })
  ok(!r.ok, 'fremdes Pad auf dem Ausweichweg: abgelehnt – ' + r.why)
  const free = shoveRoute(b, { layer: 'F.Cu', net: 1, w: 0.25, pts: [{ x: 20, y: 25 }, { x: 40, y: 25 }] })
  ok(free.ok && free.pushed === 0 && free.board === b, 'freier Weg: nichts zu schieben')
  const edge = board([[2, 5, 0.35, 55, 0.35]], [[1, 20, 5], [1, 40, 5]])
  const e = shoveRoute(edge, { layer: 'F.Cu', net: 1, w: 0.25, pts: [{ x: 20, y: 0.65 }, { x: 40, y: 0.65 }] })
  ok(!e.ok && /kante/i.test(e.why ?? ''), 'nicht über die Platinenkante schieben – ' + e.why)
}

console.log('Sperrbereich, Breiten und Bögen')
{
  const b0 = board([[2, 5, 20, 55, 20]], [[1, 20, 25], [1, 40, 25]]), route = { layer: 'F.Cu', net: 1, w: 0.25, pts: [{ x: 20, y: 20.3 }, { x: 40, y: 20.3 }] }
  const zone = (y0: number, y1: number, more = {}) => ({ ...b0, pourCutouts: [{ layer: 'F.Cu', poly: [{ x: 25, y: y0 }, { x: 35, y: y0 }, { x: 35, y: y1 }, { x: 25, y: y1 }], ...more }] })
  const k1 = shoveRoute(zone(17, 19.9, { keepout: true }), route)
  ok(!k1.ok && /Sperrbereich/.test(k1.why ?? ''), 'nicht in einen Sperrbereich schieben – ' + k1.why)
  const k2 = shoveRoute(zone(20.35, 22, { keepout: true }), route)
  ok(!k2.ok && /Sperrbereich/.test(k2.why ?? ''), 'neue Bahn darf nicht in den Sperrbereich – ' + k2.why)
  ok(shoveRoute(zone(17, 19.9), route).ok && shoveRoute(zone(17, 19.9, { keepout: true, bans: ['via', 'pour'] }), route).ok, 'nur für Kupferflächen oder Vias gesperrt: Bahn darf hinein')
  ok(!shoveRoute({ ...b0, zones: [{ layer: 'F.Cu', net: 3, polys: [[{ x: 25, y: 17 }, { x: 35, y: 17 }, { x: 35, y: 19.8 }, { x: 25, y: 19.8 }]], filled: true }] }, route).ok, 'feste Kupferform eines fremden Netzes hält die Bahn auf')

  // dicke Strombahn mit dünnem Ansatz am Pad: 5…10 mm schmal, der Rest 1 mm breit
  const w = board([[2, 5, 20, 10, 20, 55, 20]], [[1, 20, 25], [1, 40, 25]])
  const wide: Board = { ...w, tracks: w.tracks.map(t => ({ ...t, w: Math.max(t.a.x, t.b.x) > 10.01 ? 1 : 0.25 })) }
  const r = shoveRoute(wide, { layer: 'F.Cu', net: 1, w: 0.25, pts: [{ x: 7, y: 20.4 }, { x: 40, y: 20.4 }] })
  const at = (x: number, y0 = 0, y1 = 40) => r.board.tracks.filter(t => t.net === 2 && Math.min(t.a.x, t.b.x) <= x && Math.max(t.a.x, t.b.x) >= x && Math.min(t.a.y, t.b.y) >= y0 && Math.max(t.a.y, t.b.y) <= y1).map(t => t.w)
  ok(r.ok && at(50).join() === '1' && at(30).every(x => x === 1), `die breite Bahn bleibt breit (bei x = 30: ${at(30).join('/')} mm, x = 50: ${at(50).join('/')} mm) ${r.why ?? ''}`)
  ok(r.ok && at(5.5).join() === '0.25', 'der schmale Ansatz am Pad bleibt schmal')
  ok(r.ok && clean({ ...r.board, tracks: [...r.board.tracks, { layer: 'F.Cu', a: { x: 7, y: 20.4 }, b: { x: 40, y: 20.4 }, w: 0.25, net: 1 }] }), 'Abstände gelten auch mit der größeren Breite')

  // Bogen im Weg: wird nicht zur Geraden, sondern bleibt liegen
  const arc: Board = { ...b0, tracks: [{ layer: 'F.Cu', a: { x: 25, y: 22 }, m: { x: 30, y: 20.2 }, b: { x: 35, y: 22 }, w: 0.25, net: 3 }] }
  const a = shoveRoute(arc, route)
  ok(!a.ok && /Bogen/.test(a.why ?? '') && a.board === arc, 'Bogen im Weg: abgelehnt statt begradigt – ' + a.why)
}

console.log(failed ? `\n${failed} FEHLER` : '\nPush-and-Shove: alles in Ordnung')
process.exit(failed ? 1 : 0)
