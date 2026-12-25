// Wärmerechnung gegen unabhängige Bezugswerte: exakte Lösungen der Wärmeleitungsgleichung, Tabellenwerte für Luft,
// Lehrbuchbeziehungen für die Konvektion, Energiebilanz, Rasterfehler.   npx tsx tests/thermalRef.ts
import type { Board, Footprint, Pad, Vec2, Via } from '../src/core/model'
import { simulateThermal, defaultThermalSettings, thermalFields, K_FR4, K_FR4_Z, type HeatMap, type ThermalSettings } from '../src/core/thermal/solver'
import { air, enclosureAir, hConv, hForced, hNatural, hRad, nuNatural, SIGMA } from '../src/core/thermal/film'
import { importBoard } from '../src/core/importBoard'
import { demoKicadPcb } from '../src/core/demo'
import { barrelArea, viaPlatingOf } from '../src/core/rules'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FAIL '} ${m}`); if (!c) failed++ }
/** Vergleich mit Bezugswert, zulässige Abweichung in Prozent */
const near = (name: string, got: number, ref: number, pct: number, unit = '') => ok(Math.abs(got / ref - 1) * 100 <= pct, `${name}: Bezug ${ref.toPrecision(5)}${unit}, gerechnet ${got.toPrecision(5)}${unit}, Abweichung ${((got / ref - 1) * 100).toFixed(2)} % (zulässig ${pct} %)`)

const K_CU = 385
const rect = (x0: number, y0: number, x1: number, y1: number): Vec2[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]
const mkBoard = (w: number, h: number, p: Partial<Board> = {}): Board => ({
  name: 't', source: 'boardlab', thickness: 1.6, copperLayers: ['F.Cu', 'B.Cu'], copperThickness: { 'F.Cu': 0.035, 'B.Cu': 0.035 },
  outline: [rect(0, 0, w, h)], bbox: { minX: 0, minY: 0, maxX: w, maxY: h },
  graphics: [], texts: [], tracks: [], vias: [], zones: [], footprints: [], nets: ['', 'GND'], warnings: [], ...p
})
const zone = (layer: string, poly: Vec2[]) => ({ layer, net: 1, polys: [poly], filled: true })
/** P Watt gleichmäßig auf dem Rechteck (oder dem Kreis darin) einer Lage */
const source = (P: number, x0: number, y0: number, x1: number, y1: number, layer = 'F.Cu', disk = false, step = 0.05): HeatMap => {
  const nx = Math.round((x1 - x0) / step), ny = Math.round((y1 - y0) / step), data = new Float32Array(nx * ny)
  let k = 0
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) if (!disk || Math.hypot((i + 0.5) / nx - 0.5, (j + 0.5) / ny - 0.5) <= 0.5) { data[j * nx + i] = 1; k++ }
  for (let i = 0; i < data.length; i++) data[i] *= P / k
  return { ox: x0, oy: y0, dx: step, nx, ny, data, layer }
}
type Res = ReturnType<typeof simulateThermal>
const at = (r: Res, f: number, x: number, y: number) => r.layerSteady[f][Math.floor((y - r.oy) / r.dx) * r.nx + Math.floor((x - r.ox) / r.dx)] - r.ambientEff
const base: ThermalSettings = { ...defaultThermalSettings, frames: 1, duration: 1, maxCells: 1e9, minCell: 0.25, gridCheck: false }
const S = (b: Board) => thermalFields(b).gaps.reduce((a, x) => a + x, 0) * 1e-3

console.log('=== Platte durch die Dicke: ΔT = q·L/k')
{
  // gleichmäßige Quelle oben, h beiderseits fest: q_unten = h2·θ2, θ1 − θ2 = q_unten·L/kz, q = h1·θ1 + h2·θ2
  const b = mkBoard(20, 20), L = S(b), q = 1 / 4e-4, h1 = 10, h2 = 25
  const t2 = q / (h1 * (1 + h2 * L / K_FR4_Z) + h2), t1 = t2 * (1 + h2 * L / K_FR4_Z)
  const r = simulateThermal(b, [], { ...base, film: { top: h1, bottom: h2, edge: 0 } }, undefined, [source(1, 0, 0, 20, 20)])
  near('Oberseite', at(r, 0, 10, 10), t1, 0.05, ' K'); near('Unterseite', at(r, 1, 10, 10), t2, 0.05, ' K')
}

console.log('=== Rippe mit festem h: θ = q·cosh(m(L−x))/(k·t·m·sinh(mL))')
{
  // Streifen 60 × 4 mm, Kupfer beiderseits durchgehend und kurzgeschlossen (2D), Wärme an einem Ende; m² = 2h/Σ(k·t)
  const b = mkBoard(60, 4, { zones: [zone('F.Cu', rect(0, 0, 60, 4)), zone('B.Cu', rect(0, 0, 60, 4))] })
  const kt = K_CU * 2 * 35e-6 + K_FR4 * S(b), h = 12, m = Math.sqrt(2 * h / kt), L = 60e-3, P = 0.3
  const th = (x: number) => P / 4e-3 * Math.cosh(m * (L - x)) / (kt * m * Math.sinh(m * L))
  const r = simulateThermal(b, [], { ...base, model: '2d', film: { top: h, bottom: h, edge: 0 } }, undefined, [source(P, 0, 0, 0.25, 4)])
  for (const x of [5, 20, 40, 59]) near(`x = ${x} mm`, at(r, 0, x, 2), th((Math.floor((x + 0.5) / 0.25) * 0.25 + 0.125 - 0.5) * 1e-3), 0.5, ' K')
}

// Bessel-Funktionen über ihre Integraldarstellungen (Abramowitz/Stegun 9.6.16, 9.6.19, 9.6.24)
const quad = (f: (t: number) => number, b: number, n = 4000) => { let s = 0; for (let i = 0; i < n; i++) s += f((i + 0.5) * b / n); return s * b / n }
const I = (nu: number, x: number) => quad(t => Math.exp(x * Math.cos(t)) * Math.cos(nu * t), Math.PI) / Math.PI
const K = (nu: number, x: number) => quad(t => Math.exp(-x * Math.cosh(t)) * Math.cosh(nu * t), 12)
console.log('=== Kreisförmige Ausbreitung: Quelle Ø 8 mm auf runder Platine Ø 60 mm')
{
  const R = 30, a = 4, circle = Array.from({ length: 240 }, (_, i) => ({ x: 30 + R * Math.cos(i * Math.PI / 120), y: 30 + R * Math.sin(i * Math.PI / 120) }))
  const b = mkBoard(60, 60, { outline: [circle], zones: [zone('F.Cu', circle), zone('B.Cu', circle)] })
  const kt = K_CU * 2 * 35e-6 + K_FR4 * S(b), h = 11, m = Math.sqrt(2 * h / kt), P = 1, q = P / (Math.PI * (a * 1e-3) ** 2)
  // innen θ = q/2h + A·I0(mr), außen θ = B·(K0(mr) + β·I0(mr)) mit β = K1(mR)/I1(mR) (Rand dicht); θ und θ' stetig bei r = a
  const ma = m * a * 1e-3, mR = m * R * 1e-3, be = K(1, mR) / I(1, mR), U = K(0, ma) + be * I(0, ma), dU = -K(1, ma) + be * I(1, ma)
  const B = q / (2 * h) / (U - I(0, ma) * dU / I(1, ma)), A = B * dU / I(1, ma)
  const th = (r: number) => { const x = m * r * 1e-3; return r < a ? q / (2 * h) + A * I(0, x) : B * (K(0, x) + be * I(0, x)) }
  const r = simulateThermal(b, [], { ...base, model: '2d', film: { top: h, bottom: h, edge: 0 } }, undefined, [source(P, 26, 26, 34, 34, 'F.Cu', true)])
  for (const d of [0, 6, 15, 27]) { const cx = (Math.floor((30 + d - r.ox) / r.dx) + 0.5) * r.dx + r.ox - 30, cy = (Math.floor((30 - r.oy) / r.dx) + 0.5) * r.dx + r.oy - 30; near(`Radius ${d} mm`, at(r, 0, 30 + d, 30), th(Math.hypot(cx, cy)), 1, ' K') }
}

console.log('=== Räumliche Ausbreitung in FR4 ohne Kupfer: Fourierreihe der orthotropen Platte')
/** Platte a×b×t (mm) mit gleichmäßiger Quelle P auf dem mittigen Rechteck s×s oben, h oben/unten, Rand dicht: Temperatur
 *  Mitte oben und Mitte unten. Je Mode θ = A·cosh γz + B·sinh γz mit γ² = (kxy/kz)·(λ²+δ²), Randbedingungen oben/unten. */
function slab(a: number, t: number, s: number, P: number, h1: number, h2: number, kxy: number, kz: number): [number, number] {
  const M = 400, q = P / (s * s); let top = 0, bot = 0
  const f = (n: number) => n ? 2 * (Math.sin(n * Math.PI * (a + s) / (2 * a)) - Math.sin(n * Math.PI * (a - s) / (2 * a))) / (n * Math.PI) : s / a
  for (let i = 0; i <= M; i += 2) for (let j = 0; j <= M; j += 2) {
    const g = Math.max(1e-3, Math.sqrt(kxy / kz) * Math.hypot(i, j) * Math.PI / a), x = Math.min(g * t, 300), th = Math.tanh(x)
    const rb = (kz * g * th + h2) / (kz * g + h2 * th), A = q * f(i) * f(j) / (h1 + kz * g * rb), sgn = ((i / 2 + j / 2) % 2 ? -1 : 1)
    top += sgn * A; bot += sgn * A * (Math.cosh(x) - rb * Math.sinh(x))
  }
  return [top, bot]
}
for (const s of [4, 10]) {
  const b = mkBoard(40, 40), P = 0.2, h1 = 14, h2 = 9, [t1, t2] = slab(40e-3, S(b), s * 1e-3, P, h1, h2, K_FR4, K_FR4_Z)
  const r = simulateThermal(b, [], { ...base, film: { top: h1, bottom: h2, edge: 0 } }, undefined, [source(P, 20 - s / 2, 20 - s / 2, 20 + s / 2, 20 + s / 2)])
  near(`Quelle ${s} × ${s} mm, Mitte oben`, at(r, 0, 20, 20), t1, 3, ' K'); near(`Quelle ${s} × ${s} mm, Mitte unten`, at(r, 1, 20, 20), t2, 3, ' K')
}

console.log('=== Fuge zwischen zwei Kupferflächen bleibt eine Fuge')
{
  // Streifen 40 × 4 mm, Fuge 0,3 mm bei x = 20,1 (nicht auf dem Raster): Sprung = Wärmestrom·Fuge/(k·t·b) des FR4,
  // Wärmestrom = Abgabe der rechten Hälfte
  const z = (l: string) => [zone(l, rect(0, 0, 20.1, 4)), zone(l, rect(20.4, 0, 40, 4))]
  const b = mkBoard(40, 4, { zones: [...z('F.Cu'), ...z('B.Cu')] }), h = 12
  const r = simulateThermal(b, [], { ...base, model: '2d', film: { top: h, bottom: h, edge: 0 } }, undefined, [source(0.2, 0, 0, 0.25, 4)])
  let q = 0
  for (let c = 0; c < r.inside.length; c++) if (r.inside[c] && r.ox + (c % r.nx + 0.5) * r.dx > 20.25) q += 2 * h * (r.dx * 1e-3) ** 2 * (r.steady[c] - 25)
  const jump = at(r, 0, 19, 2) - at(r, 0, 21.5, 2), kt = K_CU * 70e-6 + K_FR4 * S(b)
  near('Temperatursprung', jump, q / 4e-3 * (0.3e-3 / (K_FR4 * S(b)) + 2.2e-3 / kt), 20, ' K') // Raster 0,06 mm: die Fuge wird auf ± eine Rasterspalte genau getroffen
}

console.log('=== Erwärmung über die Zeit: Körper mit einer Temperatur, θ = P/(hA)·(1 − e^(−t/τ))')
{
  const b = mkBoard(20, 20, { copperThickness: { 'F.Cu': 0.5, 'B.Cu': 0.5 }, zones: [zone('F.Cu', rect(0, 0, 20, 20)), zone('B.Cu', rect(0, 0, 20, 20))] })
  const h = 15, cap = 4e-4 * (8960 * 385 * 1e-3 + 1850 * 1100 * S(b)), hA = 2 * h * 4e-4, tau = cap / hA, P = 0.6
  const r = simulateThermal(b, [], { ...base, minCell: 0.5, frames: 20, duration: 600, film: { top: h, bottom: h, edge: 0 } }, undefined, [source(P / 2, 0, 0, 20, 20), source(P / 2, 0, 0, 20, 20, 'B.Cu')])
  let d = 0
  r.times.forEach((t, k) => { const c = r.layerFrames[0][k]; d = Math.max(d, Math.abs(c[Math.floor(r.ny / 2) * r.nx + (r.nx >> 1)] - 25 - P / hA * (1 - Math.exp(-t / tau)))) })
  ok(d < 0.003 * P / hA, `τ = ${tau.toFixed(0)} s, Endwert ${(P / hA).toFixed(1)} K: größte Abweichung aller Zeitpunkte ${d.toFixed(3)} K (${(100 * d * hA / P).toFixed(2)} %, zulässig 0,3 %)`)
}

console.log('=== Stoffwerte der Luft: Incropera, Fundamentals of Heat and Mass Transfer, Tabelle A.4')
for (const [T, k, nu, pr] of [[300, 0.0263, 15.89e-6, 0.707], [350, 0.03, 20.92e-6, 0.7], [400, 0.0338, 26.41e-6, 0.69]]) {
  const a = air(T - 273.15)
  near(`${T} K Wärmeleitfähigkeit`, a.k, k, 1.5, ' W/(m·K)'); near(`${T} K Zähigkeit`, a.nu, nu, 2.5, ' m²/s'); near(`${T} K Prandtl`, a.pr, pr, 2)
}
console.log('=== Konvektion gegen Lehrbuchbeziehungen in deren Gültigkeitsbereich (Pr = 0,71)')
{
  // senkrecht: Churchill und Chu 1975 (Int. J. Heat Mass Transfer 18), Nu = {0,825 + 0,387·Ra^(1/6)/[1 + (0,492/Pr)^(9/16)]^(8/27)}²
  for (const ra of [1e2, 1e4, 1e6, 1e8]) near(`senkrecht, Ra ${ra.toExponential(0)} (Churchill/Chu)`, nuNatural('vertical', ra), (0.825 + 0.387 * ra ** (1 / 6) / (1 + (0.492 / 0.71) ** (9 / 16)) ** (8 / 27)) ** 2, 3)
  // warme Seite oben: Lloyd und Moran 1974 (J. Heat Transfer 96), Nu = 0,54·Ra^¼ (10⁴ … 10⁷); kleiner: Goldstein u. a. 1973, 0,59·Ra^¼ (200 … 10⁴)
  for (const [ra, c] of [[300, 0.59], [3e3, 0.59], [1e5, 0.54], [1e6, 0.54]]) near(`oben, Ra ${ra.toExponential(0)} (${c}·Ra^¼)`, nuNatural('up', ra), c * ra ** 0.25, 17)
  // warme Seite unten: Grenzschichtlösung nach Schulenberg 1985 (Int. J. Heat Mass Transfer 28), L = halbe Breite. Die alte
  // Formel 0,27·Ra^¼ (L = A/U; quadratische Platte: Ra·8, Nu·2) liegt 25–40 % höher – gerechnet wird mit dem kleineren Wert
  for (const ra of [1e5, 1e6, 1e7]) {
    near(`unten, Ra ${ra.toExponential(0)} (Schulenberg)`, nuNatural('down', ra), 0.544 * ra ** 0.2 / (1 + (0.477 / 0.71) ** 0.6) ** (1 / 3), 10)
    ok(nuNatural('down', 8 * ra) / 2 < 0.27 * ra ** 0.25, `unten, Ra ${ra.toExponential(0)}: ${(100 * (nuNatural('down', 8 * ra) / 2 / (0.27 * ra ** 0.25) - 1)).toFixed(0)} % gegen 0,27·Ra^¼ (sichere Seite)`)
  }
  // vereinfachte Zahlenwertgleichung für Luft bei Raumtemperatur: h = 3,86·√(v/L)
  for (const [v, L] of [[1, 0.1], [3, 0.05]]) near(`Luftstrom ${v} m/s, ${L * 1000} mm`, hForced(v, L, 40), 3.86 * Math.sqrt(v / L), 3, ' W/(m²·K)')
  near('Strahlung 80 °C gegen 25 °C, ε 0,9', hRad(0.9, 80, 25) * 55, 0.9 * SIGMA * (353.15 ** 4 - 298.15 ** 4), 1e-6, ' W/m²')
}

console.log('=== Ganze Platine von Hand: dickes Kupfer, eine Temperatur, freie Konvektion je Seite, Strahlung, Rand')
for (const orientation of ['horizontal', 'vertical'] as const) {
  const w = 60, h = 40, b = mkBoard(w, h, { copperThickness: { 'F.Cu': 1, 'B.Cu': 1 }, thickness: 2.4, zones: [zone('F.Cu', rect(0, 0, w, h)), zone('B.Cu', rect(0, 0, w, h))] })
  const A = w * h * 1e-6, E = 2 * (w + h) * 2.4e-6, r = simulateThermal(b, [], { ...base, minCell: 0.5, orientation }, undefined, [source(2, 0, 0, w, h, 'F.Cu', false, 0.25)])
  const dT = r.steadyMax - 25
  const up = orientation === 'vertical' ? hNatural('vertical', 0.06, dT, 25) : hNatural('up', A / 0.2, dT, 25), dn = orientation === 'vertical' ? up : hNatural('down', 0.02, dT, 25), hr = hRad(0.9, 25 + dT, 25)
  near(`${orientation}: Abgabe bei ${dT.toFixed(1)} K (h oben ${(up + hr).toFixed(1)}, unten ${(dn + hr).toFixed(1)} W/(m²·K))`, dT * (A * (up + dn + 2 * hr) + E * ((up + dn) / 2 + hr)), 2, 1.5, ' W')
}

console.log('=== Vias: Sackloch verbindet nur seine Lagen, Langloch zählt mit ganzer Wand')
{
  const L = ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu'], cu = { 'F.Cu': 0.3, 'In1.Cu': 0.3, 'In2.Cu': 0.3, 'B.Cu': 0.3 }
  const vias: Via[] = Array.from({ length: 25 }, (_, i) => ({ at: { x: 2 + 4 * (i % 5), y: 2 + 4 * Math.floor(i / 5) }, d: 0.6, drill: 0.3, net: 1, span: ['F.Cu', 'In1.Cu'] as [string, string] }))
  const b = (v: Via[]) => mkBoard(20, 20, { copperLayers: L, copperThickness: cu, thickness: 2.7, zones: L.map(l => zone(l, rect(0, 0, 20, 20))), vias: v })
  const run = (v: Via[]) => simulateThermal(b(v), [], { ...base, film: { top: 0, bottom: 30, edge: 0 } }, undefined, [source(1, 0, 0, 20, 20)])
  const r0 = run([]), r1 = run(vias), /** Einschnürung im Kupfer zwischen Lochrand a und Teilfläche F (mm²) bei gleichmäßiger Zufuhr, K/W: (ln(b/a) − ¾)/(2π·k·t) */ rc = (a: number, F: number, cu: number) => (Math.log(Math.sqrt(F / Math.PI) / a) - 0.75) / (2 * Math.PI * K_CU * cu * 1e-3), mean = (r: Res, f: number) => { let s = 0, n = 0; r.layerSteady[f].forEach((v, i) => { if (r.inside[i]) { s += v; n++ } }); return s / n }
  const step = (r: Res, f: number) => mean(r, f) - mean(r, f + 1), gap = r0.gaps, bA = K_CU * barrelArea(0.3, viaPlatingOf(b([])).mm) * 1e-6 * 25
  near('oben → Innenlage 1 ohne Via', step(r0, 0), gap[0] * 1e-3 / (K_FR4_Z * 4e-4), 1, ' K')
  near('oben → Innenlage 1 mit 25 Sacklöchern', step(r1, 0), 1 / (K_FR4_Z * 4e-4 / (gap[0] * 1e-3) + 25 / (gap[0] * 1e-3 * 25 / bA + 2 * rc(0.15, 16, 0.3))), 6, ' K')
  near('Innenlage 1 → 2 unverändert', step(r1, 1), gap[1] * 1e-3 / (K_FR4_Z * 4e-4), 1, ' K')
  // 9 Durchsteck-Pads mit Langloch 1 × 3 mm und Stift: Loch = fertiges Maß, Hülse außen herum π·(1 + t)·t + 2·2·t, Stift 0,7 breit mit runden Enden, Rest Lot
  const thru = (d: number, w?: number): Footprint => ({ ref: 'J1', value: '', lib: 'x:Leer', at: { x: 0, y: 0 }, rot: 0, side: 'top', graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: true,
    pads: Array.from({ length: 9 }, (_, i) => ({ num: String(i + 1), type: 'thru', shape: 'oval', at: { x: 4 + 6 * (i % 3), y: 4 + 6 * Math.floor(i / 3) }, local: { x: 0, y: 0 }, size: { x: d + 0.8, y: (w ?? d) + 0.8 }, rot: 0, net: 1, layers: ['*.Cu', 'F.Cu', 'B.Cu'], drill: { d, w } } as unknown as Pad)) } as unknown as Footprint)
  const b2 = (f: Footprint[]) => mkBoard(20, 20, { copperThickness: { 'F.Cu': 0.5, 'B.Cu': 0.5 }, thickness: 2.6, zones: ['F.Cu', 'B.Cu'].map(l => zone(l, rect(0, 0, 20, 20))), footprints: f }), t = viaPlatingOf(b2([])).mm
  const drop = (f: Footprint[]) => step(simulateThermal(b2(f), [], { ...base, film: { top: 0, bottom: 30, edge: 0 } }, undefined, [source(1, 0, 0, 20, 20)]), 0)
  const kA = (d: number, w: number) => { const hole = Math.PI / 4 * d * d + (w - d) * d, pin = Math.PI / 4 * (d - 0.3) ** 2 + (w - d) * (d - 0.3); return 385 * (Math.PI * (d + t) * t + 2 * (w - d) * t) + 120 * pin + 58 * (hole - pin) }
  const lz = S(b2([])), pins = (ka: number, a: number) => 1 / (K_FR4_Z * 4e-4 / lz + 9 / (lz / (ka * 1e-6) + 2 * rc(a, 400 / 9, 0.5)))
  near('9 Rundlöcher 1 mm mit Stift', drop([thru(1)]), pins(kA(1, 1), 0.5), 6, ' K')
  // Nicht bestückt: nur die Kupferwand, ohne Stift und Lot
  near('9 Rundlöcher 1 mm, nicht bestückt', drop([{ ...thru(1), dnp: true }]), pins(385 * Math.PI * (1 + t) * t, 0.5), 6, ' K')
  near('9 Langlöcher 1 × 3 mm mit Stift', drop([thru(1, 3)]), pins(kA(1, 3), Math.sqrt((Math.PI / 4 + 2) / Math.PI)), 9, ' K') // Bezug mit flächengleichem Rundloch
}

console.log('=== Schmale Bahn auf blankem FR4 gegen eine räumliche Rechnung')
{
  // 40 × 20 × 1,6 mm, nur eine Bahn 30 mm × w aus 35 µm Kupfer oben, 0,5 W gleichmäßig darin, h oben 12, unten 9, Rand 10 W/(m²·K), FR4 0,6/0,3.
  // Bezug: eigenständige Finite-Volumen-Rechnung mit 12 Schichten durch die Dicke und 0,25-mm-Zellen (kein gemeinsamer Code), höchste Temperatur
  for (const [w, want] of [[0.5, 80.71], [1, 70.02], [2, 59.90]]) {
    const b = mkBoard(40, 20, { copperThickness: { 'F.Cu': 0.035, 'B.Cu': 0.035 }, thickness: 1.6, zones: [zone('F.Cu', rect(5, 10 - w / 2, 35, 10 + w / 2))] })
    near(`Bahn ${w} mm`, simulateThermal(b, [], { ...defaultThermalSettings, frames: 1, duration: 0, gridCheck: false, minCell: 0.125, maxCells: 1e6, film: { top: 12, bottom: 9, edge: 10 } }, undefined, [source(0.5, 5, 10 - w / 2, 35, 10 + w / 2)]).steadyMax - 25, want, 6, ' K')
  }
}

console.log('=== Echte Platine: Energiebilanz, Raster, Bereich')
{
  const demo = importBoard('demo.kicad_pcb', new TextEncoder().encode(demoKicadPcb()))
  const pw = [{ ref: 'Q1', power: 1.2 }, { ref: 'Q2', power: 1.2 }, { ref: 'R1', power: 0.9 }, { ref: 'U2', power: 0.7, ra: 60 }, { ref: 'U1', power: 0.15 }]
  const go = (s: Partial<ThermalSettings>, bd = demo) => simulateThermal(bd, pw, { ...defaultThermalSettings, frames: 1, duration: 0, minCell: 0.1, ...s })
  const fine = go({ maxCells: 120000 })
  for (const maxCells of [1500, 5000, 20000]) {
    const r = go({ maxCells }), e = Math.abs(r.steadyMax - fine.steadyMax)
    ok(Math.abs(r.balance) < 1e-3 && e < 1.5 * r.gridErr! + 0.5, `Zellen ${r.dx.toFixed(2)} mm: max. ${r.steadyMax.toFixed(1)} °C, wirklicher Rasterfehler ${e.toFixed(2)} K, geschätzt ${r.gridErr!.toFixed(2)} K, Bilanz ${(r.balance * 100).toFixed(4)} %`)
  }
  const n = go({ maxCells: 20000 }), b = n.basis!
  ok(b.lo! < n.steadyMax && b.hi! > n.steadyMax && b.inputs!.length >= 5 && n.parts.every(p => p.basis!.lo! < p.steadyJunction && p.basis!.hi! > p.steadyJunction), `Bereich ${b.lo!.toFixed(0)} … ${b.hi!.toFixed(0)} °C um ${n.steadyMax.toFixed(0)} °C, ${b.inputs!.length} Eingaben mit Herkunft`)
  // alle Unsicherheiten gleichzeitig in die ungünstige bzw. günstige Richtung
  const thin = (k: number): Board => ({ ...demo, copperThickness: Object.fromEntries(demo.copperLayers.map(l => [l, (demo.copperThickness[l] ?? 0.035) * k])) })
  const hot = go({ maxCells: 20000, convCal: 0.85, emissivity: 0.85, kFr4Z: 0.21 }, thin(0.85)), cold = go({ maxCells: 20000, convCal: 1.15, emissivity: 0.95, kFr4Z: 0.39 }, thin(1.15))
  ok(hot.steadyMax < b.hi! + 1 && cold.steadyMax > b.lo! - 1, `ungünstigste Annahmen zusammen ${hot.steadyMax.toFixed(1)} °C, günstigste ${cold.steadyMax.toFixed(1)} °C – im Bereich`)
  const x = go({ maxCells: 5000, cooling: 'forced', airSpeed: 2 }), y = go({ maxCells: 5000, cooling: 'forced', airSpeed: 2, flowAxis: 'y' })
  ok(x.basis!.inputs!.some(i => /Richtung/.test(i.name) && i.ask) && !y.basis!.inputs!.some(i => /Richtung/.test(i.name) && i.ask) && y.steadyMax < x.steadyMax, `Luftstrom ohne Richtung: Frage und lange Seite (${x.steadyMax.toFixed(1)} °C), längs der kurzen kühler (${y.steadyMax.toFixed(1)} °C)`)
}

console.log('=== Geschlossenes Gehäuse')
{
  // Richtwert der Schaltschrankpraxis: Stahlblech, ruhende Luft, k ≈ 5,5 W/(m²·K) zwischen Innenluft und Umgebung
  const w = 0.6, l = 0.6, h = 0.25, A = 2 * (w * l + w * h + l * h), P = 60
  const e = enclosureAir(P, 25, { w, l, h }, 2 * 0.4 * 0.4, { areaPerPerimeter: 0.1, perimeter: 1.6, short: 0.4, flow: 0.4 }, 0.12, 0.9)
  near('Durchgang 600 × 600 × 250 mm, 60 W', P / A / (e.air - 25), 5.5, 30, ' W/(m²·K)')
  ok(e.wall < e.air && e.wall > 25, `Wand ${e.wall.toFixed(1)} °C zwischen Umgebung und Innenluft ${e.air.toFixed(1)} °C`)
  const sz = { areaPerPerimeter: w * l / 2.4, short: 0.6, flow: h }, d = e.wall - 25
  near('Abgabe der Wand', d * (0.36 * (hConv('up', sz, d, 25) + hConv('down', sz, d, 25)) + 0.6 * hConv('vertical', sz, d, 25) + A * hRad(0.9, e.wall, 25)), P, 0.01, ' W')
}

console.log('=== Grenzfälle')
{
  const b = mkBoard(20, 20), run = (bd: Board, s: Partial<ThermalSettings> = {}) => simulateThermal(bd, [], { ...base, minCell: 0.5, ...s }, undefined, [source(0.2, 8, 8, 12, 12)])
  const z = run(b, { duration: 0, frames: 0 }), v = run({ ...b, vias: [{ at: { x: 10, y: 10 }, d: 0.6, drill: 0, net: 1 }] })
  ok([z, v].every(r => r.steady.every(Number.isFinite) && r.frames.every(f => f.every(Number.isFinite))) && Math.abs(z.steadyMax - v.steadyMax) < 1, 'Dauer 0, 0 Bilder, Via ohne Bohrung: endliche Zahlen, kein Zusatzleitwert')
  const one = run({ ...b, copperLayers: ['F.Cu'] })
  ok(one.fields.length === 2 && at(one, 0, 10, 10) > at(one, 1, 10, 10) + 1, `eine Kupferlage: Ober- und Unterseite getrennt (${at(one, 0, 10, 10).toFixed(1)} / ${at(one, 1, 10, 10).toFixed(1)} K)`)
  const many = run({ ...b, copperLayers: ['F.Cu', ...Array.from({ length: 10 }, (_, i) => `In${i + 1}.Cu`), 'B.Cu'] })
  ok(many.fields.length === 8 && many.fields.reduce((a, f) => a + f.layers.length, 0) === 12 && Math.abs(many.balance) < 1e-3, `12 Lagen: ${many.fields.map(f => f.name).join(', ')}`)
  let err = ''; try { run({ ...b, bbox: { minX: 0, minY: 0, maxX: 0, maxY: 0 }, outline: [] }) } catch (e) { err = (e as Error).message }
  ok(/keine Ausdehnung/.test(err), `leere Platine: ${err}`)
}

console.log(failed ? `\n${failed} Fehler` : '\nalle Prüfungen bestanden')
process.exit(failed ? 1 : 0)
