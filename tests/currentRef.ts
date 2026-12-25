// Stromlöser gegen exakte Lösungen:  npx tsx tests/currentRef.ts
//
// Trick für die Vergleiche: Der Gesamtstrom I durch jeden geschlossenen Schnitt ist gleich (Gauß). Mittelt man das Potential
// über einen Schnitt senkrecht zur Strömungsrichtung des Gebiets, gilt für den Mittelwert <V> exakt, egal wie die Anschlüsse aussehen:
//   gerader Streifen der Breite w:      d<V>/ds = I·Rs/w
//   Kreis um einen Anschluss:           d<V>/dr = I·Rs/(2π·r)      → Kreisring Rs/(2π)·ln(b/a)
//   Keil (Trapez) mit Öffnungswinkel φ: d<V>/dr = I·Rs/(φ·r)       → Rs/φ·ln(r2/r1)
// Rs = ρ/t mit ρ = 1/58 Ω·mm²/m (IEC 60028, Normkupfer bei 20 °C).
import type { Board, Footprint, Pad, Vec2, Via } from '../src/core/model'
import { currentGrid, simulateCurrent, trackLength, type CurrentResult, type CurrentTerminal } from '../src/core/current/solver'
import { barrelCopper, barrelSiemens, holeArea, holeEquivalent, wallPoints } from '../src/core/current/barrel'
import { rulesOf } from '../src/core/rules'
import { currentCgNative } from '../src/core/native/kernels'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FAIL '} ${m}`); if (!c) failed++ }
/** Vergleich mit Sollwert: Abweichung in Prozent, erlaubt tol Prozent */
const cmp = (what: string, got: number, exp: number, tol: number, unit = 'mΩ') => {
  const d = (got / exp - 1) * 100
  ok(Math.abs(d) <= tol, `${what}: ${got.toFixed(4)} ${unit}, exakt ${exp.toFixed(4)} ${unit} (${d >= 0 ? '+' : ''}${d.toFixed(2)} %, erlaubt ${tol} %)`)
}
const T35 = 0.035, RHO = 1 / 58e6, RS = RHO / (T35 * 1e-3) * 1e3 // mΩ je Quadrat, 35 µm, 20 °C
// Anschluss über eine Lotschicht (13,2 µΩ·cm, 60 µm) unter einem Bauteilanschluss auf einem Potential: Der Strom geht mit der Länge
// λ = √(ρ_Lot·h/Rs) in die Folie über (Kontaktwiderstand nach dem Leitungsmodell, H. H. Berger, Solid-State Electronics 15, 1972).
//   Pad der Länge a am Ende eines Streifens:   λ·coth(a/λ) Quadrate (gleichmäßig verteilt wären es a/3)
//   Scheibe mit Radius a, Strom vom Rand:      λ/(2π·a)·I0(a/λ)/I1(a/λ) Quadrate
const LAM = Math.sqrt(1.32e-7 * 60e-6 / (RS * 1e-3)) * 1e3, END = (a: number) => LAM / Math.tanh(a / LAM)
const bessel = (n: number, x: number) => { let s = 0, t = (x / 2) ** n; for (let k = 0; k < 60; k++) { s += t; t *= (x / 2) ** 2 / ((k + 1) * (k + 1 + n)) } return s }
const S = (maxCells = 70000) => ({ maxCells, copperTemp: 20 })

const pad = (num: string, at: Vec2, layers: string[], size: Vec2, o: Partial<Pad> = {}): Pad =>
  ({ num, type: 'smd', shape: 'rect', at, local: at, rot: 0, size, rratio: 0, layers, net: 1, ...o })
const fp = (ref: string, pads: Pad[], o: Partial<Footprint> = {}): Footprint => ({ ref, value: '', lib: '', at: { x: 0, y: 0 }, rot: 0, side: 'top', pads, graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: false, ...o })
const mk = (p: Partial<Board>): Board => ({
  name: 't', source: 'boardlab', thickness: 1.6, copperLayers: ['F.Cu', 'B.Cu'], copperThickness: { 'F.Cu': T35, 'B.Cu': T35 },
  outline: [], bbox: { minX: -60, minY: -60, maxX: 60, maxY: 60 }, graphics: [], texts: [], tracks: [], vias: [], zones: [], footprints: [], nets: ['', 'N'], warnings: [], ...p
})
const zone = (layer: string, poly: Vec2[]) => ({ layer, net: 1, polys: [poly], filled: true })
const rect = (x0: number, y0: number, x1: number, y1: number): Vec2[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]
const via = (x: number, y: number, o: Partial<Via> = {}): Via => ({ at: { x, y }, d: 0.6, drill: 0.3, net: 1, ...o })
const AB = (current = 1): CurrentTerminal[] => [{ ref: 'A', pad: '1', role: 'source', current: 0 }, { ref: 'B', pad: '1', role: 'load', current }]
/** Mittleres Potential in mV auf einer Lage über die Punkte (zwischen den Zellmitten interpoliert) */
function meanV(r: CurrentResult, layer: string, pts: Vec2[]): number {
  const v = r.layers.find(l => l.layer === layer)!.v
  let sum = 0, n = 0
  for (const p of pts) {
    const gx = (p.x - r.ox) / r.dx - 0.5, gy = (p.y - r.oy) / r.dx - 0.5, i = Math.floor(gx), j = Math.floor(gy)
    let s = 0, w = 0
    for (const [a, b] of [[0, 0], [1, 0], [0, 1], [1, 1]]) { const q = v[(j + b) * r.nx + i + a], f = (a ? gx - i : 1 - gx + i) * (b ? gy - j : 1 - gy + j); if (!Number.isNaN(q)) { s += q * f; w += f } }
    if (w > 1e-9) { sum += s / w; n++ }
  }
  return sum / n * 1e3
}
const line = (a: Vec2, b: Vec2, n = 400): Vec2[] => Array.from({ length: n }, (_, i) => ({ x: a.x + (b.x - a.x) * (i + 0.5) / n, y: a.y + (b.y - a.y) * (i + 0.5) / n }))
const arc = (c: Vec2, r: number, w0 = 0, w1 = 2 * Math.PI, n = 720): Vec2[] => Array.from({ length: n }, (_, i) => { const w = w0 + (w1 - w0) * (i + 0.5) / n; return { x: c.x + r * Math.cos(w), y: c.y + r * Math.sin(w) } })
const disc = (c: Vec2, r: number, n = 360) => arc(c, r, 0, 2 * Math.PI, n)

console.log('Gerade Leiterbahn: R = Rs·L/w')
{
  for (const deg of [0, 45, 30]) {
    const u = { x: Math.cos(deg * Math.PI / 180), y: Math.sin(deg * Math.PI / 180) }, at = (s: number, q = 0) => ({ x: u.x * s - u.y * q, y: u.y * s + u.x * q })
    const b = mk({ tracks: [{ layer: 'F.Cu', a: at(0), b: at(50), w: 1, net: 1 }], footprints: [fp('A', [pad('1', at(0), ['F.Cu'], { x: 1, y: 1 })]), fp('B', [pad('1', at(50), ['F.Cu'], { x: 1, y: 1 })])] })
    const r = simulateCurrent(b, 'N', AB(), S()), V = (s: number) => meanV(r, 'F.Cu', line(at(s, -0.45), at(s, 0.45)))
    cmp(`Bahn 1 mm × 40 mm unter ${deg}° (Raster ${r.dx.toFixed(3)} mm)`, V(5) - V(45), RS * 40, 0.01)
    if (!deg) {
      cmp('  mit Anschlüssen (Pads 1 × 1 mm, Lotschicht)', r.loads[0].resistance * 1e3, RS * (49 + 2 * END(1)), 0.1)
      ok(r.gridErr! < 0.002 && r.basis!.lo! < r.maxDrop && r.basis!.hi! > r.maxDrop && r.loads[0].basis!.hi! > r.loads[0].drop, `  Rasterfehler geschätzt ${(r.gridErr! * 100).toFixed(2)} %, Bereich ${(r.basis!.lo! * 1e3).toFixed(1)} … ${(r.basis!.hi! * 1e3).toFixed(1)} mV`)
      ok(Math.abs(r.sources![0].amps - 1) < 1e-4 && Math.abs(r.layerPower!.reduce((x, y) => x + y, 0) / r.power - 1) < 1e-5 && Math.abs(r.heat.reduce((x, y) => x + y, 0) / r.power - 1) < 1e-5, '  Quellenstrom, Wärme je Lage und Wärmekarte ergeben die Verlustleistung')
    }
  }
  // schmaler als eine Zelle, krumme Winkel: die offenen Kanten stimmen trotzdem
  for (const deg of [17, 45, 63]) {
    const u = { x: Math.cos(deg * Math.PI / 180), y: Math.sin(deg * Math.PI / 180) }, at = (s: number) => ({ x: u.x * s, y: u.y * s })
    const b = mk({ tracks: [{ layer: 'F.Cu', a: at(0), b: at(50), w: 0.15, net: 1 }], footprints: [fp('A', [pad('1', at(0), ['F.Cu'], { x: 1, y: 1 })]), fp('B', [pad('1', at(50), ['F.Cu'], { x: 1, y: 1 })])] })
    const r = simulateCurrent(b, 'N', AB(), { ...S(120), gridCheck: false }), f = r.layers[0], along = (s: number) => { const p = at(s); return f.v[Math.floor((p.y - r.oy) / r.dx) * r.nx + Math.floor((p.x - r.ox) / r.dx)] }
    // zwei Zellen, deren Mitten beliebig neben der Achse liegen: Weg längs der Bahn zwischen den Fußpunkten
    const foot = (s: number) => { const p = at(s), x = r.ox + (Math.floor((p.x - r.ox) / r.dx) + 0.5) * r.dx, y = r.oy + (Math.floor((p.y - r.oy) / r.dx) + 0.5) * r.dx; return x * u.x + y * u.y }
    cmp(`Bahn 0,15 mm unter ${deg}° bei Raster ${r.dx.toFixed(2)} mm`, (along(8) - along(42)) * 1e3, RS * (foot(42) - foot(8)) / 0.15, 0.01)
    const js = Array.from({ length: 60 }, (_, i) => { const p = at(8 + i * 0.5); return f.j[Math.floor((p.y - r.oy) / r.dx) * r.nx + Math.floor((p.x - r.ox) / r.dx)] })
    cmp('  Stromdichte in jeder Zelle der Bahn', js.reduce((a, v) => Math.abs(v - 1 / (0.15 * T35)) > Math.abs(a - 1 / (0.15 * T35)) ? v : a, js[0]), 1 / (0.15 * T35), 0.1, 'A/mm²')
  }
}

console.log('Bogen: R = Rs·φ/ln(ra/ri)')
{
  const R = 5, w = 2, b = mk({ tracks: [{ layer: 'F.Cu', a: { x: -R, y: 0 }, m: { x: 0, y: -R }, b: { x: R, y: 0 }, w, net: 1 }, { layer: 'F.Cu', a: { x: -R, y: 0 }, b: { x: -R, y: 6 }, w, net: 1 }, { layer: 'F.Cu', a: { x: R, y: 0 }, b: { x: R, y: 6 }, w, net: 1 }],
    footprints: [fp('A', [pad('1', { x: -R, y: 6 }, ['F.Cu'], { x: 2, y: 1 })]), fp('B', [pad('1', { x: R, y: 6 }, ['F.Cu'], { x: 2, y: 1 })])] })
  // Längs eines Strahls ist das Potential im reinen Bogen gleich; Mittel über den Strahl
  const V = (r: CurrentResult, deg: number) => { const c = Math.cos(deg * Math.PI / 180), s = -Math.sin(deg * Math.PI / 180); return meanV(r, 'F.Cu', line({ x: c * 4.1, y: s * 4.1 }, { x: c * 5.9, y: s * 5.9 })) }
  for (const cells of [2000, 70000]) { const r = simulateCurrent(b, 'N', AB(), { ...S(cells), gridCheck: false }); cmp(`Halbkreis Radius 5 mm, Breite 2 mm, 40° … 140° (Raster ${r.dx.toFixed(3)} mm)`, V(r, 140) - V(r, 40), RS * (100 * Math.PI / 180) / Math.log(6 / 4), 0.5) }
}

console.log('Engstelle: zwei Stufen der Breite 10 → 1 → 10 mm')
{
  // Stufe im Streifen (N. Marcuvitz, Waveguide Handbook, Abschn. 5.26, statischer Grenzfall), Breiten a < b, eine Kante bündig, α = a/b:
  // X = [(α + 1/α)·ln((1 + α)/(1 − α)) + 2·ln((1 − α²)/(4α))]/π Quadrate zusätzlich. Mittige Stufe: zwei halbe Streifen parallel, also X/2.
  const al = 0.1, X = ((al + 1 / al) * Math.log((1 + al) / (1 - al)) + 2 * Math.log((1 - al * al) / (4 * al))) / Math.PI
  const b = mk({ zones: [zone('F.Cu', [{ x: 0, y: -5 }, { x: 30, y: -5 }, { x: 30, y: -0.5 }, { x: 34, y: -0.5 }, { x: 34, y: -5 }, { x: 64, y: -5 }, { x: 64, y: 5 }, { x: 34, y: 5 }, { x: 34, y: 0.5 }, { x: 30, y: 0.5 }, { x: 30, y: 5 }, { x: 0, y: 5 }])],
    footprints: [fp('A', [pad('1', { x: 0.5, y: 0 }, ['F.Cu'], { x: 1, y: 10 })]), fp('B', [pad('1', { x: 63.5, y: 0 }, ['F.Cu'], { x: 1, y: 10 })])] })
  for (const cells of [5000, 70000]) {
    const r = simulateCurrent(b, 'N', AB(), { ...S(cells) }), V = (x: number) => meanV(r, 'F.Cu', line({ x, y: -4.95 }, { x, y: 4.95 })), exp = RS * (4 + 3.6 + X)
    cmp(`Engstelle 1 × 4 mm (Raster ${r.dx.toFixed(3)} mm)`, V(12) - V(52), exp, 2)
    ok(Math.abs(r.loads[0].resistance * 1e3 / (exp + RS * (22 + 2 * END(1)) / 10) - 1) <= r.gridErr!, `  wahrer Fehler ${((r.loads[0].resistance * 1e3 / (exp + RS * (22 + 2 * END(1)) / 10) - 1) * 100).toFixed(2)} % liegt in der Schätzung ±${(r.gridErr! * 100).toFixed(2)} %`)
  }
}

console.log('Wärmefalle (vier Stege 0,25 mm, Spalt 0,25 mm) in einer großen Fläche: grobes Raster')
{
  // Ohne geschlossene Lösung: Vergleich mit einem Raster von 0,07 mm. Geprüft wird die Fehlerschätzung und das selbsttätige Verfeinern.
  const hole = (c: Vec2): Vec2[][] => [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([sx, sy]) => [{ x: 0.125, y: 0.75 }, { x: 1, y: 0.75 }, { x: 1, y: 0.125 }, { x: 0.75, y: 0.125 }, { x: 0.75, y: 0.5 }, { x: 0.125, y: 0.5 }].map(p => ({ x: c.x + sx * p.x, y: c.y + sy * p.y })))
  const at = [{ x: 12, y: 15 }, { x: 48, y: 15 }], b = mk({ zones: [{ layer: 'F.Cu', net: 1, polys: [rect(0, 0, 60, 30)], holes: [at.flatMap(hole)], filled: true }], footprints: [fp('A', [pad('1', at[0], ['F.Cu'], { x: 1.5, y: 1 })]), fp('B', [pad('1', at[1], ['F.Cu'], { x: 1.5, y: 1 })])] })
  const ref = simulateCurrent(b, 'N', AB(), { ...S(350000), gridCheck: false }), R0 = ref.loads[0].resistance
  for (const cells of [3000, 12000, 50000]) {
    const g = currentGrid(b, 1, cells)!, raw = simulateCurrent(b, 'N', AB(), { ...S(cells), gridCheck: false }).loads[0].resistance, r = simulateCurrent(b, 'N', AB(), S(cells)), e = r.loads[0].resistance / R0 - 1
    ok(Math.abs(e) <= r.gridErr! + 0.002, `Raster ${g.dx.toFixed(3)}${r.dx < g.dx ? ' → ' + r.dx.toFixed(3) : ''} mm: ${(r.loads[0].resistance * 1e3).toFixed(3)} mΩ gegen ${(R0 * 1e3).toFixed(3)} mΩ bei ${ref.dx.toFixed(3)} mm, Fehler ${(e * 100).toFixed(2)} % (ohne Verfeinern ${((raw / R0 - 1) * 100).toFixed(2)} %), geschätzt ±${(r.gridErr! * 100).toFixed(2)} %`)
    if (cells === 3000) ok(r.dx < g.dx, '  zu grob: selbst verfeinert')
  }
}

console.log('Zwei Bahnen desselben Netzes dicht nebeneinander: kein Kurzschluss durch das Raster')
{
  // Hin und zurück, Breite 0,25 mm, Abstand 0,15 mm: Potential zwischen zwei Schnitten weit weg vom Umkehrpunkt, je 10 mm Weg
  const tr = (x0: number, y0: number, x1: number, y1: number) => ({ layer: 'F.Cu', a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, w: 0.25, net: 1 })
  const b = mk({ tracks: [tr(0, 0, 20, 0), tr(20, 0, 20, 0.4), tr(20, 0.4, 0, 0.4), tr(0, 0.4, 0, 3), tr(0, 0, 0, -3)], zones: [zone('F.Cu', rect(-20, 3, 20, 23))], footprints: [fp('A', [pad('1', { x: 0, y: -3 }, ['F.Cu'], { x: 0.5, y: 0.5 })]), fp('B', [pad('1', { x: 0, y: 4 }, ['F.Cu'], { x: 1, y: 1 })])] })
  const fine = simulateCurrent(b, 'N', AB(), { ...S(100000), gridCheck: false }).loads[0].resistance * 1e3
  for (const cells of [20000, 9000, 6000, 4000]) { const r = simulateCurrent(b, 'N', AB(), { ...S(cells), gridCheck: false }); cmp(`Raster ${r.dx.toFixed(3)} mm gegen ${currentGrid(b, 1, 100000)!.dx.toFixed(3)} mm`, r.loads[0].resistance * 1e3, fine, 2) }
  ok(fine > RS * (5.5 + 39) / 0.25 && fine < RS * (5.5 + 41.5) / 0.25, `ganzer Weg ${fine.toFixed(1)} mΩ (Handrechnung ${(RS * 5.5 / 0.25).toFixed(1)} + ${(RS * 40 / 0.25).toFixed(1)} mΩ)`)
}

console.log('Trapez (Keil): R = Rs/φ·ln(r2/r1)')
{
  // Breite 2 mm → 10 mm auf 40 mm: Spitze des Keils bei x = −10, halber Winkel atan(0,1)
  const half = Math.atan(0.1), b = mk({ zones: [zone('F.Cu', [{ x: 0, y: -1 }, { x: 40, y: -5 }, { x: 40, y: 5 }, { x: 0, y: 1 }])], footprints: [fp('A', [pad('1', { x: 0.25, y: 0 }, ['F.Cu'], { x: 0.5, y: 2 })]), fp('B', [pad('1', { x: 39.75, y: 0 }, ['F.Cu'], { x: 0.5, y: 9.9 })])] })
  const r = simulateCurrent(b, 'N', AB(), S()), c = { x: -10, y: 0 }, V = (q: number) => meanV(r, 'F.Cu', arc(c, q, -half * 0.995, half * 0.995))
  cmp('Trapez 2 → 10 mm, Radius 13 → 45 mm um die Spitze', V(13) - V(45), RS * Math.log(45 / 13) / (2 * half), 0.7)
}

console.log('Rechtwinklige Ecke: 1 − 2·ln 2/π = 0,5587 Quadrate')
{
  // Schwarz-Christoffel für den Winkel gleicher Breite w: dz/dt = (w/π)·(t + 1)/(t·√(t² − 1)), also z = (w/π)·(arcosh t + arcsec t).
  // Weit im Schenkel ist die Weglänge ab der Außenecke s = (w/π)·(ln 2t + π/2), das Potential (I·Rs/π)·ln t. Beide Schenkel:
  // R/Rs = s1/w + s2/w − 1 − 2·ln 2/π; ab der INNENecke gemessen (s = L + w): L1/w + L2/w + 1 − 2·ln 2/π.
  const w = 4, C = 1 - 2 * Math.LN2 / Math.PI
  const b = mk({ zones: [zone('F.Cu', [{ x: 0, y: 0 }, { x: 24, y: 0 }, { x: 24, y: w }, { x: w, y: w }, { x: w, y: 24 }, { x: 0, y: 24 }])], footprints: [fp('A', [pad('1', { x: 23.5, y: 2 }, ['F.Cu'], { x: 1, y: 4 })]), fp('B', [pad('1', { x: 2, y: 23.5 }, ['F.Cu'], { x: 4, y: 1 })])] })
  for (const cells of [20000, 200000]) {
    const r = simulateCurrent(b, 'N', AB(), S(cells))
    const got = (meanV(r, 'F.Cu', line({ x: 18, y: 0.02 }, { x: 18, y: 3.98 })) - meanV(r, 'F.Cu', line({ x: 0.02, y: 18 }, { x: 3.98, y: 18 }))) / RS - 28 / w
    cmp(`Ecke, Raster ${r.dx.toFixed(3)} mm`, got, C, 3, 'Quadrate')
  }
}

console.log('Kreisring: R = Rs/(2π)·ln(b/a), zwei Anschlüsse auf großer Fläche: Rs/π·arcosh(d/2a)')
{
  // Kreisscheibe Radius 30 mm, Anschlüsse Radius a = 0,75 mm bei ±4 mm, dazu je Anschluss der Übergang durch die Lotschicht.
  const p = 4, a = 0.75, D = 30, round: Partial<Pad> = { shape: 'circle' }
  const b = mk({ zones: [zone('F.Cu', disc({ x: 0, y: 0 }, D))], footprints: [fp('A', [pad('1', { x: -p, y: 0 }, ['F.Cu'], { x: 2 * a, y: 2 * a }, round)]), fp('B', [pad('1', { x: p, y: 0 }, ['F.Cu'], { x: 2 * a, y: 2 * a }, round)])] })
  const r = simulateCurrent(b, 'N', AB(), S(250000)), V = (q: number) => meanV(r, 'F.Cu', arc({ x: p, y: 0 }, q))
  cmp(`Kreisring 1 → 3 mm um die Last (Raster ${r.dx.toFixed(3)} mm)`, V(3) - V(1), RS / (2 * Math.PI) * Math.log(3), 0.5)
  // Rand der Scheibe leitet nicht: Spiegelquellen bei D²/p geben (Rs/π)·ln((D² + p²)/(D² − p²)) dazu
  cmp('zwei Anschlüsse, Abstand 8 mm, Radius 0,75 mm', r.loads[0].resistance * 1e3, RS / Math.PI * (Math.acosh(p / a) + Math.log((D * D + p * p) / (D * D - p * p))) + 2 * RS * LAM / (2 * Math.PI * a) * bessel(0, a / LAM) / bessel(1, a / LAM), 1)
}

console.log('Via zwischen zwei Flächen: 2·Rs/(2π)·ln(b/a) + ρ·Δz/(π·(d + t)·t), Hülse außen um das fertige Loch')
{
  const t = 0.018, d = 0.3, dz = 1.565, Rh = RHO * dz * 1e-3 / (Math.PI * (d + t) * t * 1e-6) * 1e3
  const b = mk({ zones: [zone('F.Cu', rect(-10, -10, 10, 10)), zone('B.Cu', rect(-10, -10, 10, 10))], vias: [via(0, 0)], footprints: [fp('A', [pad('1', { x: -9, y: 0 }, ['F.Cu'], { x: 1, y: 19 })]), fp('B', [pad('1', { x: 9, y: 0 }, ['B.Cu'], { x: 1, y: 19 })])] })
  for (const cells of [800000, 200000, 50000, 12000]) {
    const r = simulateCurrent(b, 'N', AB(2), S(cells)), v = r.vias[0]
    cmp(`Raster ${r.dx.toFixed(3)} mm: Fläche (r = 3 mm) → Hülse → Fläche`, (meanV(r, 'F.Cu', arc({ x: 0, y: 0 }, 3)) - meanV(r, 'B.Cu', arc({ x: 0, y: 0 }, 3))) / 2, Rh + RS / Math.PI * Math.log(3 / (d / 2 + t)), 5)
    if (cells === 200000) { cmp('  Hülse allein (Verlust / I²)', v.power / 4 * 1e3, Rh, 0.1); ok(Math.abs(v.amps - 2) < 1e-3 && v.steps.length === 1, `  Strom im Via ${v.amps.toFixed(4)} A`) }
  }
}

console.log('Vier Lagen (JLC04161H-7628: 0,2104 / 1,065 / 0,2104 mm), A-58')
{
  const L4 = ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu'], cu = { 'F.Cu': 0.035, 'In1.Cu': 0.0175, 'In2.Cu': 0.0175, 'B.Cu': 0.035 }
  // Mitte Kupfer bis Mitte Kupfer
  const z1 = 0.0175 + 0.2104 + 0.00875, z2 = 0.00875 + 1.065 + 0.00875, t = 0.018
  const Rh = (d: number, dz: number) => RHO * dz * 1e-3 / (Math.PI * (d + t) * t * 1e-6) * 1e3
  const base = { copperLayers: L4, copperThickness: cu, stackup: { id: 'JLC04161H-7628' } }
  const tr = (layer: string, x0: number, x1: number) => ({ layer, a: { x: x0, y: 0 }, b: { x: x1, y: 0 }, w: 1, net: 1 })
  // Kette aus vergrabenen Vias: F.Cu → In1 → In2 → B.Cu
  const chain = mk({ ...base, tracks: [tr('F.Cu', 0, 10), tr('In1.Cu', 10, 20), tr('In2.Cu', 20, 30), tr('B.Cu', 30, 40)],
    vias: [via(10, 0, { span: ['F.Cu', 'In1.Cu'] }), via(20, 0, { span: ['In1.Cu', 'In2.Cu'] }), via(30, 0, { span: ['In2.Cu', 'B.Cu'] })],
    footprints: [fp('A', [pad('1', { x: 0, y: 0 }, ['F.Cu'], { x: 1, y: 1 })]), fp('B', [pad('1', { x: 40, y: 0 }, ['B.Cu'], { x: 1, y: 1 })])] })
  const r = simulateCurrent(chain, 'N', AB(2), S())
  ;[z1, z2, z1].forEach((z, i) => cmp(`Kette, Via ${i + 1} (${z.toFixed(3)} mm)`, r.vias[i].power / 4 * 1e3, Rh(0.3, z), 0.6))
  // Gesamt eingegrenzt: Bahnen von Mitte zu Mitte, dazu je Bahnende am Via (Kreis a = d/2 + t in der Bahnbreite w) bei gleichmäßig
  // verteiltem Strom 1/(2π)·ln(w/(2π·a)) Quadrate (Quelle im Halbstreifen, Spiegelung) – das ist nach Thomson die obere Grenze;
  // liegt der ganze Kreis auf einem Potential, sind es 2π·a²/(4·w²) Quadrate weniger – die untere. Das runde Bahnende gibt bis 0,02 dazu.
  const a = 0.168, up = Math.log(1 / (2 * Math.PI * a)) / (2 * Math.PI), ends = 2 * RS + 4 * 2 * RS
  const mid = RS * (9.5 + 9.5 + 2 * END(1)) + 2 * RS * 20 + Rh(0.3, 2 * z1 + z2), lo = mid + ends * (up - Math.PI * a * a / 2), hi = mid + ends * (up + 0.02), tot = r.loads[0].resistance * 1e3
  ok(tot > lo * 0.998 && tot < hi * 1.002, `Kette gesamt ${tot.toFixed(2)} mΩ, Grenzen ${lo.toFixed(2)} … ${hi.toFixed(2)} mΩ (±0,2 % Raster)`)
  // Durchgehendes Via, auf den Innenlagen mit Freistellung (Netz hat dort anderswo Kupfer): ein Sprung über alle Lagen, nicht 1/3
  const anti = mk({ ...base, tracks: [tr('F.Cu', 0, 10), tr('B.Cu', 10, 20), tr('In1.Cu', 0, 5), tr('In2.Cu', 0, 5)], vias: [via(10, 0, { bare: ['In1.Cu', 'In2.Cu'] })],
    footprints: [fp('A', [pad('1', { x: 0, y: 0 }, ['F.Cu'], { x: 1, y: 1 })]), fp('B', [pad('1', { x: 20, y: 0 }, ['B.Cu'], { x: 1, y: 1 })])] })
  const q = simulateCurrent(anti, 'N', AB(2), S())
  cmp('Freistellung auf In1/In2: Hülse über die ganze Dicke', q.vias[0].power / 4 * 1e3, Rh(0.3, 2 * z1 + z2), 0.6)
  // Durchgehendes Via mit Abgang auf In1: nur der kurze Abschnitt F.Cu–In1 trägt den Strom
  const stub = mk({ ...base, tracks: [tr('F.Cu', 0, 10), tr('In1.Cu', 10, 20), tr('B.Cu', 0, 5)], vias: [via(10, 0)], footprints: [fp('A', [pad('1', { x: 0, y: 0 }, ['F.Cu'], { x: 1, y: 1 })]), fp('B', [pad('1', { x: 20, y: 0 }, ['In1.Cu'], { x: 1, y: 1 })])] })
  const s = simulateCurrent(stub, 'N', AB(2), S())
  // die kurze Hülse trägt auf der Seite der Bahnen mehr: Verlust knapp über I²·R bei gleichmäßiger Verteilung (nie darunter)
  cmp('Abgang auf In1: nur 0,237 mm Hülse', s.vias[0].power / 4 * 1e3, Rh(0.3, z1), 2)
  ok(s.vias[0].power / 4 * 1e3 >= Rh(0.3, z1) * 0.9999, 'ungleich verteilter Strom macht nie weniger Verlust als gleich verteilter')
  ok(s.vias[0].steps.length === 2 && Math.abs(s.vias[0].steps[0] - 2) < 1e-3 && s.vias[0].steps[1] < 1e-3, `Strom je Übergang ${s.vias[0].steps.map(a => a.toFixed(3)).join(' / ')} A`)
  ok(!!r.basis?.inputs?.some(i => i.name === 'Abstand der Kupferlagen' && /0,237 mm, .*1,083 mm/.test(i.value) && i.trust === 'platine'), 'Lagenabstände und ihre Herkunft stehen in der Grundlage')
  const guess = simulateCurrent({ ...chain, stackup: undefined }, 'N', AB(2), S())
  ok(!!guess.basis?.inputs?.some(i => i.name === 'Abstand der Kupferlagen' && i.trust === 'richtwert' && i.ask), 'ohne gewählten Lagenaufbau: als Richtwert mit Rückfrage')
}

console.log('Zwei Lagen parallel, an den Enden mit Vias verbunden')
{
  const tr = (layer: string, x0: number, x1: number) => ({ layer, a: { x: x0, y: 0 }, b: { x: x1, y: 0 }, w: 2, net: 1 })
  // je Ende vier Vias quer zur Bahn: Die Einschnürung bleibt klein gegen die 80 mm Bahn
  const vias = [10, 90].flatMap(x => [-0.75, -0.25, 0.25, 0.75].map(y => via(x, y, { d: 0.5 })))
  const b = mk({ tracks: [tr('F.Cu', 0, 100), tr('B.Cu', 10, 90)], vias, footprints: [fp('A', [pad('1', { x: 0, y: 0 }, ['F.Cu'], { x: 1, y: 2 })]), fp('B', [pad('1', { x: 100, y: 0 }, ['F.Cu'], { x: 1, y: 2 })])] })
  const r = simulateCurrent(b, 'N', AB(4), S(150000)), t = 0.018
  const Rv = RHO * 1.565e-3 / (4 * Math.PI * 0.318 * t * 1e-6) * 1e3, Rf = RS * 80 / 2, Rb = Rf + 2 * Rv
  const V = (x: number) => meanV(r, 'F.Cu', line({ x, y: -0.97 }, { x, y: 0.97 }))
  cmp('100 × 2 mm, davon 80 mm doppelt', (V(3) - V(97)) / 4, RS * 14 / 2 + Rf * Rb / (Rf + Rb), 1)
  const I = r.vias.slice(0, 4).reduce((a, v) => a + v.amps, 0)
  cmp('Strom in der unteren Lage', I, 4 * Rf / (Rf + Rb), 1, 'A')
}

console.log('Durchsteck-Pad: Hülse und Lot, Befund ohne Bestückung')
{
  const t = 0.018, dz = 1.565e-3, two = (o: Partial<Footprint>, drill: Pad['drill'] = { d: 1 }, size = { x: 2, y: 2 }) => mk({
    tracks: [{ layer: 'F.Cu', a: { x: 0, y: 0 }, b: { x: 10, y: 0 }, w: 2, net: 1 }, { layer: 'B.Cu', a: { x: 10, y: 0 }, b: { x: 20, y: 0 }, w: 2, net: 1 }],
    footprints: [fp('A', [pad('1', { x: 0, y: 0 }, ['F.Cu'], { x: 1, y: 2 })]), fp('B', [pad('1', { x: 20, y: 0 }, ['B.Cu'], { x: 1, y: 2 })]), fp('J1', [pad('1', { x: 10, y: 0 }, ['F.Cu', 'B.Cu'], size, { type: 'thru', shape: 'oval', drill })], o)] })
  const cuA = Math.PI * 1.018 * t, snA = Math.PI / 4
  const R = (b: Board) => { const v = simulateCurrent(b, 'N', AB(2), S()).vias[0]; return { r: v.power / 4 * 1e3, v } }
  const full = R(two({})), empty = R(two({ dnp: true })), hole = R(two({ lib: 'MountingHole:M3' }))
  cmp('Loch 1,0 mm mit Lot (13,2 µΩ·cm)', full.r, dz / (cuA * 1e-6 / RHO + snA * 1e-6 / 1.32e-7) * 1e3, 0.6)
  cmp('Loch 1,0 mm leer (nicht bestückt)', empty.r, RHO * dz / (cuA * 1e-6) * 1e3, 0.6)
  ok(full.v.solder === true && empty.v.solder === false && Math.abs(hole.r / empty.r - 1) < 1e-9, `Befestigungsloch zählt als leer (Faktor Lot ${(empty.r / full.r).toFixed(2)})`)
  // Langloch 1 × 3 mm: Umfang des Stadions in Wandmitte π·(1 + t) + 2·2; mit 2 µm Wand, damit sich der Strom gleichmäßig verteilt
  const slot = two({ dnp: true }, { d: 1, w: 3 }, { x: 3, y: 5 })
  cmp('Langloch 1 × 3 mm leer, Wand 2 µm', R({ ...slot, rules: { ...rulesOf(slot), viaPlating: 0.002 } }).r, RHO * dz / ((Math.PI * 1.002 + 4) * 0.002e-6) * 1e3, 0.6)
  const none = simulateCurrent(two({}, { d: 0 }), 'N', AB(2), S())
  ok(!none.loads[0].connected && none.vias.length === 0, 'A-226: Pad ohne Loch (Bohrung 0) verbindet die Lagen nicht')
}

console.log('Leeres Loch in einer Fläche: wie eine Scheibe der Dicke t·tanh(h/a)')
{
  // Streifen w = 10 mm, Loch a = 1,5 mm: Dipol β·a² mit β = (1 − s)/(1 + s), s = Ersatzdicke/Foliendicke. Zusatzwiderstand
  // 2π·β·a²/w² Quadrate, durch die gespiegelten Dipole der Ränder um 1/(1 − β·a²·π²/(3·w²)) größer.
  const a = 1.5, w = 10, s = 0.018 * Math.tanh(1.565 / a) / T35, beta = (1 - s) / (1 + s), extra = 2 * Math.PI * beta * a * a / (w * w) / (1 - beta * a * a * Math.PI ** 2 / (3 * w * w))
  const run = (o: Partial<Footprint>) => {
    const b = mk({ zones: [zone('F.Cu', rect(0, 0, 40, w))], footprints: [fp('A', [pad('1', { x: 0.5, y: 5 }, ['F.Cu'], { x: 1, y: 10 })]), fp('B', [pad('1', { x: 39.5, y: 5 }, ['F.Cu'], { x: 1, y: 10 })]), fp('H1', [pad('1', { x: 20, y: 5 }, ['F.Cu'], { x: 4, y: 4 }, { type: 'thru', shape: 'circle', drill: { d: 2 * a } })], o)] })
    const r = simulateCurrent(b, 'N', AB(), S(150000)), V = (x: number) => meanV(r, 'F.Cu', line({ x, y: 0.05 }, { x, y: 9.95 }))
    return (V(5) - V(35)) / RS - 3
  }
  // Vergleich gegen dieselbe Fläche mit gefülltem Loch: So fällt der Rasterfehler der Streifenbreite (Drittelzelle) heraus
  const full = run({})
  cmp('Zusatz durch das leere Loch', run({ dnp: true }) - full, extra, 2, 'Quadrate')
  ok(Math.abs(full) < 0.004, `mit Lot gefüllt: kein Zusatz (${full.toFixed(4)} Quadrate)`)
}

console.log('Anschlüsse: großes Pad, Stift von der Bauteilseite, mehrere Quellen')
{
  // Pad 6 × 2 mm am Ende einer 2-mm-Bahn: Der Strom geht an der Vorderkante über, nicht gleichmäßig (das wären 6/3/2 = 1 Quadrat mehr)
  const big = mk({ tracks: [{ layer: 'F.Cu', a: { x: 0, y: 0 }, b: { x: 20, y: 0 }, w: 2, net: 1 }], footprints: [fp('A', [pad('1', { x: 0, y: 0 }, ['F.Cu'], { x: 2, y: 2 })]), fp('B', [pad('1', { x: 23, y: 0 }, ['F.Cu'], { x: 6, y: 2 })])] })
  cmp('Pad 6 × 2 mm', simulateCurrent(big, 'N', AB(), S()).loads[0].resistance * 1e3, RS * (19 + 2 * LAM) / 2, 0.5)
  // Stift eines Steckers auf der Oberseite, Bahn auf der Unterseite: Der Strom geht durch Kupferwand und Lot nach unten und steht bei den Hülsen
  const pin = (side: 'top' | 'bottom') => simulateCurrent(mk({ tracks: [{ layer: 'B.Cu', a: { x: 0, y: 0 }, b: { x: 20, y: 0 }, w: 2, net: 1 }], footprints: [fp('A', [pad('1', { x: 0, y: 0 }, ['F.Cu', 'B.Cu'], { x: 2, y: 2 }, { type: 'thru', shape: 'circle', drill: { d: 1 } })], { side }), fp('B', [pad('1', { x: 20, y: 0 }, ['B.Cu'], { x: 1, y: 2 })])] }), 'N', AB(3), S())
  const t = pin('top'), u = pin('bottom'), Rp = 1.565e-3 / (Math.PI * 1.018 * 0.018e-6 / RHO + Math.PI / 4 * 1e-6 / 1.32e-7) * 1e3
  ok(Math.abs(t.vias[0].amps - 3) < 1e-3 && u.vias[0].amps < 0.05, `Strom durch das Loch des Steckerstifts ${t.vias[0].amps.toFixed(3)} A, von unten bestückt ${u.vias[0].amps.toFixed(3)} A`)
  // etwas mehr als die Hülse allein, weil der Strom unten nur zu einer Seite abfließt (0 … 17 %)
  cmp('  Unterschied = Widerstand der gefüllten Hülse', (t.loads[0].resistance - u.loads[0].resistance) * 1e3 / 1.08, Rp, 9)
  // zwei Quellen an 1 mm und 3 mm langen Wegen: Aufteilung nach Leitwert (19,25 : 39,25 Quadrate) und Hinweis in der Grundlage
  const two = mk({ tracks: [{ layer: 'F.Cu', a: { x: 0, y: 0 }, b: { x: 60, y: 0 }, w: 1, net: 1 }], footprints: [fp('A', [pad('1', { x: 0, y: 0 }, ['F.Cu'], { x: 1, y: 1 }), pad('2', { x: 60, y: 0 }, ['F.Cu'], { x: 1, y: 1 })]), fp('B', [pad('1', { x: 20, y: 0 }, ['F.Cu'], { x: 0.2, y: 1 })])] })
  const q = simulateCurrent(two, 'N', [{ ref: 'A', pad: '1', role: 'source', current: 0 }, { ref: 'A', pad: '2', role: 'source', current: 0 }, { ref: 'B', pad: '1', role: 'load', current: 3 }], S())
  cmp('Strom der näheren Quelle', q.sources![0].amps, 3 * (39.4 + LAM) / (19.4 + LAM + 39.4 + LAM), 0.5, 'A')
  ok(q.basis!.inputs!.some(i => /mehrere Quellen/.test(i.name) && /A.1 .* A, A.2/.test(i.value)), '  Aufteilung steht in der Grundlage')
}

console.log('Einzelheiten: Bögen, gleiche Padnummern, Hilfsfunktionen, Kern')
{
  const A = { x: 0, y: 0 }, m = { x: 5, y: 5 }, B = { x: 0, y: 10 } // Halbkreis Radius 5
  cmp('A-62: Länge eines Bogens', trackLength({ a: A, m, b: B }), 5 * Math.PI, 0.1, 'mm')
  const ring = mk({ tracks: [{ layer: 'F.Cu', a: { x: 5, y: 0 }, m: { x: -5, y: 0 }, b: { x: 5, y: 0.05 }, w: 1, net: 1 }] }), g = currentGrid(ring, 1, 20000)!
  ok(g.cells > 15000 && g.cells < 25000, `A-62: fast geschlossener Bogen zählt mit seiner Fläche (${g.cells} Zellen bei ${g.dx.toFixed(3)} mm, Ziel 20000)`)
  // zwei Pads „2" (Kühlfahne und Pin) an getrennten Bahnen: ein Anschluss
  const tr = (y: number) => ({ layer: 'F.Cu', a: { x: 0, y }, b: { x: 20, y }, w: 1, net: 1 })
  const dbl = mk({ tracks: [tr(0), tr(5)], footprints: [fp('A', [pad('1', { x: 0, y: 0 }, ['F.Cu'], { x: 1, y: 1 }), pad('1', { x: 0, y: 5 }, ['F.Cu'], { x: 1, y: 1 })]), fp('B', [pad('1', { x: 20, y: 0 }, ['F.Cu'], { x: 1, y: 1 }), pad('1', { x: 20, y: 5 }, ['F.Cu'], { x: 1, y: 1 })])] })
  cmp('A-62: gleiche Padnummer an zwei Bahnen', simulateCurrent(dbl, 'N', AB(), S()).loads[0].resistance * 1e3, RS * (19 + 2 * END(1)) / 2, 0.3)
  ok(Math.abs(barrelCopper(0.3, 0.018) - Math.PI * 0.318 * 0.018) < 1e-12 && barrelCopper(0, 0.018) === 0 && barrelSiemens(0, 0.018, RHO, 0, true) === 0 && Math.abs(holeArea(1, 3) - Math.PI / 4 - 2) < 1e-12, 'Hülsenfläche π·(d + t)·t, ohne Loch 0')
  ok(Math.abs(holeEquivalent(0.15, 0.018, 0, 1.6) - 0.018) < 1e-6 && Math.abs(holeEquivalent(0.15, 0.018, 0.8, 0.8) - 0.036) < 1e-5, 'enges Loch: außen 1×, innen 2× Wanddicke')
  const wp = wallPoints({ a: { x: -1, y: 0 }, b: { x: 1, y: 0 }, r: 0.5 }, 0.5, 0.01), gap = wp.map((p, i) => Math.hypot(p.x - wp[(i + 1) % wp.length].x, p.y - wp[(i + 1) % wp.length].y))
  ok(Math.max(...gap) < 0.0101 && Math.min(...gap) > 0.0095 && Math.abs(wp.length * 0.01 - Math.PI - 4) < 0.02, 'Umlauf um ein Langloch gleichmäßig verteilt')
  // A-225: der Rust-Kern lehnt Nummerierungen ab, die er nicht rechnen darf (dann rechnet TypeScript)
  const f = (v: number[]) => Float64Array.from(v), i = (v: number[]) => Int32Array.from(v)
  const cg = (nr: number[], nd: number[]) => currentCgNative(3, { gr: f([1, 1, 1]), gd: f([1, 1, 1]), nr: i(nr), nd: i(nd), diag: f([2, 2, 2]), b: f([0, 0, -1]), active: Uint8Array.from([0, 1, 1]) }, { ea: [], eb: [], eg: [] }, 50, 1e-9)
  if (cg([1, 2, -1], [-1, -1, -1])) {
    ok(!cg([1, 2, 3], [-1, -1, -1]), 'A-225: rechter Nachbar hinter dem letzten Knoten abgelehnt')
    ok(!cg([1, -1, -1], [2, 2, -1]), 'A-225: zwei Knoten mit demselben unteren Nachbarn abgelehnt')
    ok(!cg([1, 2, -1], [-1, 0, -1]) && !cg([1, 2, -1], [-1, 3, -1]), 'unterer Nachbar davor oder außerhalb abgelehnt')
  } else console.log('  –   Rust-Kern nicht verfügbar, Prüfung der Nummerierung entfällt')
}
console.log(failed ? `\n${failed} Test(s) fehlgeschlagen` : '\nStromlöser gegen exakte Lösungen: alles in Ordnung')
process.exit(failed ? 1 : 0)
