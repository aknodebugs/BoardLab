// Induktivität von Schleifen im Kupfer (core/emc/loopL.ts) gegen exakte Lösungen:  npx tsx tests/loopL.ts
//   (a) Teilinduktivität zweier Quadrate gegen Zahlenintegration; zwei Fäden gegen die Neumann-Formel
//   (b) Loch in großer, ideal leitender Fläche: L = µ0·d. Der Fluss durch ein Loch ist derselbe Quotient wie der Leitwert einer runden
//       Öffnung zwischen zwei Halbräumen, G = σ·d (Engewiderstand R = ρ/d, Maxwell/Holm) – mit σ → µ0.
//   (c) langer Streifen über breiter Fläche: L je Länge = µ0·ε0/C, C aus dem Querschnittslöser calc/field2d.ts (anderes Verfahren)
//   (d) Rechteckschleife aus schmalem Streifen: Neumann-Integral, Streifen mit Randstrom = Draht mit Radius w/4 (konforme Abbildung)
//   (e) dieselbe über einer Fläche: minus Gegeninduktivität zum Spiegelbild im Abstand 2h (geschlossene Formel paralleler Fäden)
//   (f) eine Schleife auf der Platine: Fläche darunter senkt, Schlitz in der Fläche erhöht den Wert
import type { Board, Footprint, Pad, Vec2, Zone } from '../src/core/model'
import { line2d } from '../src/core/calc/field2d'
import { barMutual, openEdges, solveLoop, squareKernel, type Raster2 } from '../src/core/emc/loopL'
import { loopInductance } from '../src/core/emc/loopBoard'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FEHLER '} ${m}`); if (!c) failed++ }
const de = (v: number, d = 3) => v.toFixed(d).replace('.', ',')
const pct = (a: number, b: number) => (a / b - 1) * 100
const within = (got: number, want: number, lo: number, hi: number, m: string, unit = 'nH') => { const p = pct(got, want); ok(p >= lo && p <= hi, `${m}: ${de(got)} ${unit}, exakt ${de(want)} (${p >= 0 ? '+' : ''}${de(p, 2)} %)`) }
const grid = (x0: number, y0: number, x1: number, y1: number, dx: number): Raster2 => ({ ox: x0 - 1.38 * dx, oy: y0 - 1.38 * dx, dx, nx: Math.ceil((x1 - x0) / dx) + 3, ny: Math.ceil((y1 - y0) / dx) + 3 })
const rect = (x0: number, y0: number, x1: number, y1: number): Vec2[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]

console.log('(a) Teilinduktivitäten')
{
  const K = squareKernel(4, 4, 0.7), n = 20; let s = 0
  for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) for (let c = 0; c < n; c++) for (let d = 0; d < n; d++) s += 1 / Math.hypot((a - c) / n + 2, (b - d) / n + 1, 0.7)
  within(K[4 + 2], s / n ** 4, -0.02, 0.02, 'zwei Quadrate, versetzt um (2, 1), Abstand 0,7', '')
  within(squareKernel(1, 1, 0)[0], 4 * Math.log(1 + Math.SQRT2) - 4 / 3 * (Math.SQRT2 - 1), -1e-6, 1e-6, 'Quadrat mit sich selbst (geschlossen: 4·ln(1+√2) − 4/3·(√2−1))', '')
  const l = 1.5, d = 0.4 // gleich lange Fäden nebeneinander: µ0/2π·l·(asinh(l/d) − √(1+d²/l²) + d/l)
  within(barMutual(0, l, 0, l, d), 0.2 * l * (Math.asinh(l / d) - Math.sqrt(1 + d * d / l / l) + d / l), -1e-6, 1e-6, 'zwei parallele Fäden')
}

console.log('(b) Loch in großer Fläche')
{
  const hole = (R: number, n: number) => {
    const g = grid(-R, -R, R, R, 2 * R / n), c = (r: number) => Array.from({ length: 180 }, (_, k) => ({ x: r * Math.cos(k * Math.PI / 90), y: r * Math.sin(k * Math.PI / 90) }))
    return solveLoop({ g, sheets: [{ z: 0, ...openEdges([[c(R), c(1)]], g) }], posts: [], cut: { sheet: 0, a: { x: 0.0123, y: 0 }, b: { x: 0.0123, y: R + 1 } } }).L
  }
  const want = 0.4 * Math.PI * 2, L4 = hole(4, 64), L8 = hole(8, 126)
  // In der unendlichen Fläche fließt außerhalb von R noch der Anteil 2/π·asin(a/R) des Stroms. Der Fehler der abgeschnittenen Fläche
  // fällt darum mit a/R, der Grenzwert folgt aus zwei Außenradien.
  ok(L4 > L8 && L8 > want, `Außenradius 4 und 8 Lochradien: ${de(L4)} und ${de(L8)} nH, von oben gegen µ0·d`)
  within(2 * L8 - L4, want, -2, 2, 'Grenzwert unendliche Fläche, µ0·d')
}

console.log('(c) Streifen über Fläche, nH je mm')
for (const [w, h, lo, hi] of [[1, 1, -1, 1], [1, 0.21, -4, 1], [0.5, 1.5, -0.5, 2]]) {
  const strip = (l: number, n: number) => {
    const m = 6 * h + w, dx = w / n, g = grid(-1, -m, l + 1, m, dx), end = (x: number) => { const c: number[] = []; for (let j = 0; j < g.ny; j++) { const y = g.oy + (j + 0.5) * dx; if (Math.abs(y) < w / 2) c.push(j * g.nx + Math.floor((x - g.ox) / dx)) } return c }
    return solveLoop({ g, sheets: [{ z: 0, ...openEdges([[rect(0, -w / 2, l, w / 2)]], g) }, { z: h, ...openEdges([[rect(-1, -m, l + 1, m)]], g) }], posts: [{ a: 0, b: 1, cells: end(dx / 2) }, { a: 0, b: 1, cells: end(l - dx / 2) }], cut: { sheet: 0, a: { x: l / 2 + 0.0123, y: -w }, b: { x: l / 2 + 0.0123, y: w } } }).L
  }
  // Unterschied zweier Längen: die Enden fallen heraus. Zwei Rasterweiten → Grenzwert
  const per = (n: number) => (strip(10, n) - strip(6, n)) / 4, f = per(h > 1 ? 6 : 8), c = per(h > 1 ? 3 : 4)
  within(2 * f - c, line2d({ w, t: 0.001, below: [{ h, er: 1 }] }).l * 1e6, lo, hi, `Breite ${de(w, 1)}, Höhe ${de(h, 2)} mm (Raster ${de(pct(f, c), 1)} %)`, 'nH/mm')
}

console.log('(c2) Hin oben, zurück unten, dazwischen zwei Vias')
{
  // Neumann: gerade Fäden der Länge l im Abstand a, L = 0,2·(l·ln((l + √(l² + a²))/a) − √(l² + a²) + a) nH/mm; Streifen = Draht mit w/4, Via mit seinem Radius
  const L = (l: number, a: number) => 0.2 * (l * Math.log((l + Math.hypot(l, a)) / a) - Math.hypot(l, a) + a), l = 10, h = 3, w = 0.5, r = 0.15
  const run = (dx: number) => {
    const g = grid(-1, -w / 2 - 1, l + 1, w / 2 + 1, dx), bar = () => openEdges([[rect(-r, -w / 2, l + r, w / 2)]], g)
    const ring = (x: number) => [...new Set(Array.from({ length: 24 }, (_, k) => Math.floor((r * Math.sin(k * Math.PI / 12) - g.oy) / dx) * g.nx + Math.floor((x + r * Math.cos(k * Math.PI / 12) - g.ox) / dx)))]
    return solveLoop({ g, sheets: [{ z: 0, ...bar() }, { z: h, ...bar() }], posts: [{ a: 0, b: 1, cells: ring(0) }, { a: 0, b: 1, cells: ring(l) }], cut: { sheet: 0, a: { x: l * 0.487, y: -w }, b: { x: l * 0.487, y: w } } }).L
  }
  within(2 * run(0.05) - run(0.1), 2 * (L(l, w / 4) - L(l, h)) + 2 * (L(h, r) - L(h, l)), -3, 3, `10 x 3 mm hochkant, davon Vias ${de(2 * (L(h, r) - L(h, l)))} nH`)
}

console.log('(d) Rechteckschleife, (e) über einer Fläche')
const wire = (a: number, b: number, r: number) => 0.4 * (a * Math.log(2 * a / r) + b * Math.log(2 * b / r) + 2 * Math.hypot(a, b) - a * Math.asinh(a / b) - b * Math.asinh(b / a) - 2 * (a + b))
{
  const Mp = (l: number, d: number) => 0.2 * l * (Math.asinh(l / d) - Math.sqrt(1 + d * d / l / l) + d / l)
  const mirror = (a: number, b: number, d: number) => 2 * (Mp(a, d) - Mp(a, Math.hypot(b, d)) + Mp(b, d) - Mp(b, Math.hypot(a, d)))
  const ring = (a: number, b: number, w: number, dx: number, h = 0, rot = 0) => {
    const m = h ? Math.max(a, b) * 0.75 + 4 * h : 0.5, R = Math.hypot(a, b) / 2 + w + m, g = rot ? grid(-R, -R, R, R, dx) : grid(-a / 2 - w - m, -b / 2 - w - m, a / 2 + w + m, b / 2 + w + m, dx)
    const c = Math.cos(rot), s = Math.sin(rot), T = (p: Vec2[]) => p.map(q => ({ x: q.x * c - q.y * s, y: q.x * s + q.y * c })), [p, q] = T([{ x: 0.0123, y: 0 }, { x: 0.0123, y: b }])
    const sheets = [{ z: 0, ...openEdges([[T(rect(-a / 2 - w / 2, -b / 2 - w / 2, a / 2 + w / 2, b / 2 + w / 2)), T(rect(-a / 2 + w / 2, -b / 2 + w / 2, a / 2 - w / 2, b / 2 - w / 2))]], g) }]
    if (h) sheets.push({ z: h, ...openEdges([[rect(-999, -999, 999, 999)]], g) })
    return solveLoop({ g, sheets, posts: [], cut: { sheet: 0, a: p, b: q } }).L
  }
  for (const [a, b, w] of [[10, 6, 0.5], [10, 6, 0.25], [20, 20, 0.5]]) within(ring(a, b, w, w / 4), wire(a, b, w / 4), -1, 1, `${a} × ${b} mm, Streifen ${de(w, 2)} mm`)
  for (const deg of [30, 45]) within(ring(10, 6, 0.5, 0.125, 0, deg * Math.PI / 180), wire(10, 6, 0.125), -1, 1, `um ${deg}° gedreht`)
  for (const h of [1.5, 3]) { const f = ring(10, 6, 0.5, 0.25, h), c = ring(10, 6, 0.5, 0.5, h); within(2 * f - c, wire(10, 6, 0.125) - mirror(10, 6, 2 * h), -1, 1, `Fläche ${de(h, 1)} mm darunter`) }
}

console.log('(f) auf der Platine')
{
  const pad = (num: string, x: number, y: number, net: number): Pad => ({ num, type: 'smd', shape: 'rect', at: { x, y }, local: { x: 0, y: 0 }, rot: 0, size: { x: 0.8, y: 0.8 }, rratio: 0, layers: ['F.Cu'], net })
  const zone = (layer: string, net: number, polys: Vec2[][], holes?: Vec2[][][]): Zone => ({ layer, net, polys, holes, filled: true })
  const A = [pad('1', 14, 13, 1), pad('2', 14, 17, 2)], B = [pad('1', 22, 13, 1), pad('2', 22, 17, 2)]
  const fp = (ref: string, pads: Pad[]) => ({ ref, value: '', lib: '', at: pads[0].at, rot: 0, side: 'top', pads, graphics: [], localGraphics: [], texts: [], models: [], props: {} }) as unknown as Footprint
  const b = (zones: Zone[]): Board => ({
    name: 't', source: 'boardlab', thickness: 1.6, copperLayers: ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu'], copperThickness: { 'F.Cu': 0.035, 'In1.Cu': 0.0152, 'In2.Cu': 0.0152, 'B.Cu': 0.035 }, outline: [rect(0, 0, 36, 30)], bbox: { minX: 0, minY: 0, maxX: 36, maxY: 30 },
    graphics: [], texts: [], vias: [], zones, nets: ['', 'A', 'B', 'GND'], warnings: [], footprints: [fp('C1', A), fp('U1', B)],
    tracks: [{ layer: 'F.Cu', a: A[0].at, b: B[0].at, w: 0.5, net: 1 }, { layer: 'F.Cu', a: A[1].at, b: B[1].at, w: 0.5, net: 2 }]
  }) as Board
  const L = (zones: Zone[]) => { const r = loopInductance(b(zones), [1, 2], [{ ref: 'C1', a: A[1], b: A[0], side: 'top' }, { ref: 'U1', a: B[0], b: B[1], side: 'top' }], [...A, ...B].map(p => p.at)); if (!r.nH) throw new Error(r.why); return r }
  const free = L([]), plane = L([zone('In1.Cu', 3, [rect(1, 1, 35, 29)])]), slot = L([zone('In1.Cu', 3, [rect(1, 1, 35, 29)], [[rect(17.5, 5, 18.5, 25)]])]), deep = L([zone('B.Cu', 3, [rect(1, 1, 35, 29)])])
  ok(free.nH! > wire(8, 4, 0.2) * 0.99 && free.nH! < wire(8, 4, 0.125) * 1.01, `8 × 4 mm ohne Fläche: ${de(free.nH!, 2)} nH, zwischen den Rechteckschleifen aus 0,8 mm (${de(wire(8, 4, 0.2), 2)}) und 0,5 mm Streifen (${de(wire(8, 4, 0.125), 2)})`)
  // Unabhängiger Überschlag: zwei Bahnen 0,5 mm und zwei Bauteilstreifen 0,8 mm (0,5 mm höher) als Leitungen über der Fläche, L je Länge aus dem Querschnitt
  const per = (w: number, h: number) => line2d({ w, t: 0.001, below: [{ h, er: 1 }] }).l * 1e6, z1 = 0.0175 + 0.2104 + 0.0076, est = 16 * per(0.5, z1) + 8 * per(0.8, z1 + 0.5)
  const off = pct(plane.nH!, est) // Pads und Ecken sind breiter als die Leitungsstücke: der wahre Wert liegt darunter
  ok(off > -14 && off < 3, `Fläche in 0,21 mm Tiefe: ${de(plane.nH!, 2)} nH, als vier Leitungsstücke gerechnet ${de(est, 2)} nH (${de(pct(plane.nH!, est), 1)} %)`)
  ok(deep.nH! > plane.nH! && deep.nH! < free.nH!, `Fläche erst auf der Unterseite: ${de(deep.nH!, 2)} nH`)
  ok(slot.nH! > plane.nH! * 1.1, `Schlitz quer unter der Schleife: ${de(slot.nH!, 2)} nH`)
  ok(plane.basis!.lo! < plane.nH! && plane.basis!.hi! > plane.nH! && plane.basis!.inputs!.some(i => i.name === 'Lagenaufbau' && i.trust === 'geschaetzt' && !!i.ask), `Bereich ${de(plane.basis!.lo!, 2)} bis ${de(plane.basis!.hi!, 2)} nH, angenommener Lagenaufbau mit Rückfrage`)
}
console.log(failed ? `\n${failed} FEHLER` : '\nalle Prüfungen ok')
process.exit(failed ? 1 : 0)
