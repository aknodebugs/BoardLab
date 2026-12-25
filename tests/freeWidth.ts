// Freie Kupferbreite zwischen zwei Anschlüssen: schneller Weg (Raster + genaue Engstelle) gegen Formeln und gegen das
// langsame Schrumpfen der ganzen Fläche
//   npx tsx tests/freeWidth.ts
import Clipper from 'clipper-lib'
import type { Board, Vec2 } from '../src/core/model'
import { freeWidth, freeWidthNet, freeWidthOf } from '../src/core/edit/pour'
import { innerDistance } from '../src/core/calc/widest'
import { circlePoints } from '../src/core/geom'

const ClipperLib = Clipper as any
let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const rect = (x0: number, y0: number, x1: number, y1: number): Vec2[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]
const at = (w: number, soll: number, tol = 0.011) => Math.abs(w - soll) <= tol

console.log('Formeln')
const A = [rect(0, 4, 1, 6)], B = [rect(39, 4, 40, 6)]
ok(at(freeWidth([rect(0, 0, 40, 10)], [], A, B), 10), 'Streifen 40 × 10 mm: 10 mm')
ok(at(freeWidth([rect(0, 0, 40, 10)], [circlePoints({ x: 20, y: 4 }, 1.5, 96)], A, B), 4.5), 'Bohrung 3 mm im Streifen: Lücke zum Rand 4,5 mm')
ok(at(freeWidth([rect(0, 0, 40, 10)], [circlePoints({ x: 20, y: 3 }, 1, 96), circlePoints({ x: 20.8, y: 7 }, 1, 96)], A, B), Math.hypot(0.8, 4) - 2), 'zwei Bohrungen schräg: Lücke zwischen ihnen')
ok(at(freeWidth([rect(0, 0, 40, 10)], [rect(20, 0.3, 20.4, 10)], A, B), 0.3), 'Schlitz bis auf 0,3 mm: 0,3 mm')
ok(at(freeWidth([rect(0, 0, 40, 10)], [rect(20, 0, 20.004, 9.2)], A, B), 0.8), '4 µm schmaler Spalt trennt trotzdem')
ok(freeWidth([rect(0, 0, 40, 10)], [rect(20, -1, 20.01, 11)], A, B) === 0, 'durchgehender Spalt: nicht verbunden')
ok(freeWidth([rect(0, 0, 100, 100)], [], [rect(0, 10, 1, 90)], [rect(99, 10, 100, 90)], 40) === 40, 'große Fläche: Obergrenze')
// Pad 1 × 1 mm in der Ecke: Der Streifen endet, sobald sein Rand das Pad auf 0,03 mm erreicht → d·(√2 − 1) = √2 + 0,03
{ const w = freeWidth([rect(0, 0, 100, 100)], [], [rect(0, 0, 1, 1)], [rect(99, 99, 100, 100)], 40), soll = 2 * (Math.SQRT2 + 0.03) / (Math.SQRT2 - 1); ok(w <= soll + 0.01 && w > soll - 0.05, `Pads in den Ecken einer großen Fläche: ${w} mm (Formel ${soll.toFixed(2)})`) }

console.log('Umweg')
{
  // U-Form: Anschlüsse 10 mm auseinander, der einzige Weg läuft 90 mm weit außen herum
  const arm: Vec2[] = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 16 }, { x: 0, y: 16 }, { x: 0, y: 11 }, { x: 95, y: 11 }, { x: 95, y: 5 }, { x: 0, y: 5 }]
  const b = { copperLayers: ['F.Cu'], zones: [{ layer: 'F.Cu', net: 1, polys: [arm], filled: true }] } as unknown as Board
  ok(at(freeWidthNet(b, 1, 'F.Cu', [], [rect(0, 1, 1, 4)], [rect(0, 12, 1, 15)]), 5), 'Weg weit außerhalb der Anschlüsse zählt mit')
}

console.log('Schnell gegen langsam, 60 zufällige Flächen')
{
  let seed = 7
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 }
  const S = 1e4, path = (p: Vec2[]) => { const q = p.map(v => ({ X: Math.round(v.x * S), Y: Math.round(v.y * S) })); const ar = q.reduce((s, v, i) => { const w = q[(i + 1) % q.length]; return s + v.X * w.Y - w.X * v.Y }, 0); return ar < 0 ? q.reverse() : q }
  let over = 0, under = 0, fast = 0, slow = 0, open = 0
  for (let k = 0; k < 60; k++) {
    const W = 15 + 30 * rnd(), H = 10 + 20 * rnd(), holes: Vec2[][] = []
    for (let n = Math.floor(4 + 26 * rnd()); n > 0; n--) {
      const x = 3 + (W - 6) * rnd(), y = H * rnd(), r = 0.3 + 1.4 * rnd()
      const l = rnd() < 0.6 ? circlePoints({ x, y }, r, 24) : (() => { const c = Math.cos(3 * rnd()), s = Math.sin(3 * rnd()), h = Math.hypot(c, s); return rect(-r, -0.2, r, 0.2).map(p => ({ x: x + (p.x * c - p.y * s) / h, y: y + (p.x * s + p.y * c) / h })) })()
      holes.push(l)
    }
    const base = freeCopper(rect(0, 0, W, H), holes), from = [rect(0, H / 2 - 1, 1.2, H / 2 + 1)], to = [rect(W - 1.2, H / 2 - 1, W, H / 2 + 1)]
    const t0 = performance.now(), a = freeWidthOf(base, from, to, 40), t1 = performance.now(), b = freeWidthOf(base, from, to, 40, true), t2 = performance.now()
    fast += t1 - t0; slow += t2 - t1
    if ((a === 0) !== (b === 0)) open++
    over = Math.max(over, a - b); under = Math.max(under, b - a)
  }
  ok(open === 0 && over <= 0.021 && under <= 0.1, `höchstens ${over.toFixed(2)} mm zu viel, ${under.toFixed(2)} mm zu wenig`)
  function freeCopper(outer: Vec2[], cut: Vec2[][]) {
    return clip(path(outer), cut.map(path)) // dieselbe Bibliothek, die auch die Flächen gießt
  }
}
function clip(subj: { X: number; Y: number }[], cut: { X: number; Y: number }[][]) {
  const c = new ClipperLib.Clipper(), out = new ClipperLib.Paths()
  c.AddPaths([subj], ClipperLib.PolyType.ptSubject, true); c.AddPaths(cut, ClipperLib.PolyType.ptClip, true)
  c.Execute(ClipperLib.ClipType.ctDifference, out, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero)
  return out as { X: number; Y: number }[][]
}

console.log('Große Fläche mit vielen Löchern: in Stufen abgetragen')
{
  // 60 × 40 mm, 180 überlappende runde Löcher; frei bleibt ein Streifen, in den ein gedrehtes Quadrat ragt
  const P = (x: number, y: number) => ({ X: Math.round(x * 1e4), Y: Math.round(y * 1e4) }), sq = (x: number, y: number) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => ({ x: x + a, y: y + b }))
  const holes = Array.from({ length: 180 }, (_, i) => Array.from({ length: 96 }, (_, k) => P(2 + (i % 60) * 0.95 + 0.7 * Math.cos(k * Math.PI / 48), 25 + Math.floor(i / 60) * 5 + 0.7 * Math.sin(k * Math.PI / 48))))
  const base = clip([P(0, 0), P(60, 0), P(60, 40), P(0, 40)], [...holes, [P(30, 6), P(34, 10), P(30, 14), P(26, 10)]]) as unknown as Parameters<typeof freeWidthOf>[0]
  const n = base.reduce((s, p) => s + p.length, 0), A = [sq(3, 12)], B = [sq(57, 12)]
  const slow = freeWidthOf(base, A, B, 40, true), memo = {}, quick = freeWidthOf(base, A, B, 40, false, memo), again = freeWidthOf(base, A, B, 40, false, memo)
  ok(n > 5000 && slow > 5 && slow < 30 && Math.abs(quick - slow) <= 0.02 && again === quick, `${n} Ecken: ${quick} mm, in einem Zug ${slow} mm; mit gemerkten Zwischenständen gleich`)
}
console.log('Distanztransformation')
{
  const nx = 40, ny = 30, m = new Uint8Array(nx * ny).fill(1)
  for (const [x, y] of [[3, 4], [30, 22], [17, 9], [0, 29]]) m[y * nx + x] = 0
  const d = innerDistance(m, nx, ny)
  let e = 0
  for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) e = Math.max(e, Math.abs(d[y * nx + x] - Math.min(...[[3, 4], [30, 22], [17, 9], [0, 29]].map(([a, b]) => Math.hypot(x - a, y - b)))))
  ok(e < 1e-4, 'exakt')
}
console.log(failed ? `\n${failed} FEHLER` : '\nFreie Breite: alles in Ordnung')
process.exit(failed ? 1 : 0)
