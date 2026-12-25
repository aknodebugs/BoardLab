// Wärmemodell mit Feldern je Lage (Modell „lagen") gegen Referenzfälle prüfen:  npx tsx tests/thermalLayers.ts
//   (a) Kupferfläche oben mit Wärmequelle, Fläche unten: 0 gegen 9 Vias → mit Vias viel kleinere Differenz oben/unten
//   (b) Wärmeleitwert eines Via-Felds gegen die Handrechnung G = N·k·A/L (1D, Hülse als Kupferrohr)
//   (c) Grenzfall sehr starke Kopplung in z → Endzustand wie im alten 2D-Plattenmodell
import type { Board, Via } from '../src/core/model'
import { simulateThermal, defaultThermalSettings, thermalFields, K_FR4_Z, type HeatMap, type ThermalSettings } from '../src/core/thermal/solver'
import { barrelArea, viaPlatingOf } from '../src/core/rules'
import { barrelCopper } from '../src/core/current/barrel'
import { importBoard } from '../src/core/importBoard'
import { demoKicadPcb } from '../src/core/demo'
import { stackupOf } from '../src/core/stackup'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FAIL '} ${m}`); if (!c) failed++ }
const K_CU = 385

const square = (x0: number, y0: number, x1: number, y1: number) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]
const mkBoard = (p: Partial<Board>): Board => ({
  name: 't', source: 'boardlab', thickness: 1.6, copperLayers: ['F.Cu', 'B.Cu'], copperThickness: { 'F.Cu': 0.035, 'B.Cu': 0.035 },
  outline: [square(0, 0, 20, 20)], bbox: { minX: 0, minY: 0, maxX: 20, maxY: 20 },
  graphics: [], texts: [], tracks: [], vias: [], zones: [], footprints: [], nets: ['', 'GND'], warnings: [], ...p
})
/** Wärmequelle als Raster: P Watt gleichmäßig auf dem Rechteck, auf einer Lage */
const source = (P: number, x0: number, y0: number, x1: number, y1: number, layer = 'F.Cu'): HeatMap => {
  const dx = 0.1, nx = Math.round((x1 - x0) / dx), ny = Math.round((y1 - y0) / dx)
  return { ox: x0, oy: y0, dx, nx, ny, data: new Float32Array(nx * ny).fill(P / (nx * ny)), layer }
}
const via = (x: number, y: number): Via => ({ at: { x, y }, d: 0.6, drill: 0.3, net: 1 })
const meanOf = (f: Float32Array, inside: Uint8Array) => { let s = 0, k = 0; for (let i = 0; i < f.length; i++) if (inside[i]) { s += f[i]; k++ } return s / k }
const atXY = (r: { nx: number; dx: number; ox: number; oy: number }, f: Float32Array, x: number, y: number) => f[Math.floor((y - r.oy) / r.dx) * r.nx + Math.floor((x - r.ox) / r.dx)]
const quiet: ThermalSettings = { ...defaultThermalSettings, frames: 4, duration: 60, maxCells: 20000 }

console.log('=== (a) Fläche oben mit 1 W, Fläche unten: 0 gegen 9 Vias unter der Quelle')
{
  const zones = [{ layer: 'F.Cu', net: 1, polys: [square(5, 5, 15, 15)], filled: true }, { layer: 'B.Cu', net: 1, polys: [square(1, 1, 19, 19)], filled: true }]
  const vias9: Via[] = []
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) vias9.push(via(10 + i, 10 + j))
  const run = (vias: Via[]) => simulateThermal(mkBoard({ zones, vias }), [], quiet, undefined, [source(1, 9, 9, 11, 11)])
  const r0 = run([]), r9 = run(vias9)
  const d = (r: typeof r0) => atXY(r, r.layerSteady[0], 10, 10) - atXY(r, r.layerSteady[1], 10, 10)
  console.log(`  ohne Vias: oben ${atXY(r0, r0.layerSteady[0], 10, 10).toFixed(2)} °C, unten ${atXY(r0, r0.layerSteady[1], 10, 10).toFixed(2)} °C, Differenz ${d(r0).toFixed(2)} K`)
  console.log(`  9 Vias:    oben ${atXY(r9, r9.layerSteady[0], 10, 10).toFixed(2)} °C, unten ${atXY(r9, r9.layerSteady[1], 10, 10).toFixed(2)} °C, Differenz ${d(r9).toFixed(2)} K`)
  ok(r0.model === 'lagen' && r0.fields.length === 2, 'zwei Felder (Ober- und Unterseite)')
  ok(d(r0) > 3 && d(r9) < 0.4 * d(r0), `mit Vias deutlich kleinere Differenz oben/unten (${d(r9).toFixed(2)} K statt ${d(r0).toFixed(2)} K, ${(100 * d(r9) / d(r0)).toFixed(0)} %)`)
  ok(r9.steadyMax < r0.steadyMax - 1, `Höchsttemperatur sinkt mit Vias (${r9.steadyMax.toFixed(1)} statt ${r0.steadyMax.toFixed(1)} °C)`)
  // Energiebilanz: eingespeist = Summe der Quellen
  ok(Math.abs(r9.totalPower - 1) < 1e-6 && Math.abs(r9.copperPower - 1) < 1e-6, 'Quelle auf der Oberseite vollständig eingespeist (1 W)')
}

console.log('=== (b) Leitwert eines Via-Felds gegen G = N·k·A/L')
{
  // dicke Kupferflächen (fast gleichwarm), gleichmäßige Quelle oben, Vias gleichmäßig verteilt; Wärmeabgabe linear
  // (fester Wärmeübergang, Rand dicht), beide Seiten gleich: ΔT = P/(2G + hA)  ⇒  G = (P/ΔT − hA)/2
  const zones = [{ layer: 'F.Cu', net: 1, polys: [square(0, 0, 20, 20)], filled: true }, { layer: 'B.Cu', net: 1, polys: [square(0, 0, 20, 20)], filled: true }]
  const base = { thickness: 2.6, copperThickness: { 'F.Cu': 0.5, 'B.Cu': 0.5 }, zones }
  const vias: Via[] = []
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) vias.push(via(2.5 + 5 * i, 2.5 + 5 * j))
  const st: ThermalSettings = { ...quiet, film: { top: 90, bottom: 90, edge: 0 } }
  const P = 2
  const G = (b: Board) => {
    const r = simulateThermal(b, [], st, undefined, [source(P, 0, 0, 20, 20)])
    const dT = meanOf(r.layerSteady[0], r.inside) - meanOf(r.layerSteady[1], r.inside)
    let cells = 0; for (const v of r.inside) cells += v
    const A = cells * (r.dx * 1e-3) ** 2, h = r.hAvg / 2
    return { g: (P / dT - h * A) / 2, dT, A, r }
  }
  const b0 = mkBoard(base), bv = mkBoard({ ...base, vias })
  const g0 = G(b0), gv = G(bv)
  const L = thermalFields(bv).gaps[0] * 1e-3, t = viaPlatingOf(bv).mm
  const gVia = vias.length * K_CU * barrelArea(0.3, t) * 1e-6 / L
  const gFr4 = K_FR4_Z * g0.A / L
  const sim = gv.g - g0.g
  console.log(`  L = ${(L * 1e3).toFixed(2)} mm, Hülse ${t * 1000} µm: FR4 allein Handrechnung ${gFr4.toFixed(4)} W/K, Simulation ${g0.g.toFixed(4)} W/K`)
  console.log(`  ${vias.length} Vias (Bohrung 0,3 mm): Handrechnung G = N·k·A/L = ${gVia.toFixed(4)} W/K (R = ${(1 / gVia).toFixed(1)} K/W), Simulation ${sim.toFixed(4)} W/K (R = ${(1 / sim).toFixed(1)} K/W), Abweichung ${(100 * (sim / gVia - 1)).toFixed(1)} %`)
  ok(Math.abs(g0.g / gFr4 - 1) < 0.03, `FR4 quer: Simulation auf 3 % an der Handrechnung (${(100 * (g0.g / gFr4 - 1)).toFixed(1)} %)`)
  ok(Math.abs(sim / gVia - 1) < 0.05, `Via-Feld: Simulation auf 5 % an der Handrechnung (${(100 * (sim / gVia - 1)).toFixed(1)} %; Rest: Ausbreitung in den Flächen)`)
}

console.log('=== (c) Grenzfall: sehr starke Kopplung in z → altes 2D-Modell')
{
  // gleiche Kupferbelegung oben und unten: im Grenzfall das 2D-Modell – bis auf Zellen am Kupferrand, wo das 2D-Modell Kupfer
  // und FR4 aller Ebenen gemeinsam in Reihe rechnet, das Lagenmodell je Ebene (dort trägt das FR4 der Zwischenebenen mit)
  const zones = [{ layer: 'F.Cu', net: 1, polys: [square(3, 3, 17, 12)], filled: true }, { layer: 'B.Cu', net: 1, polys: [square(3, 3, 17, 12)], filled: true }]
  const b = mkBoard({ zones })
  const hm = [source(1, 4, 4, 6, 6)]
  const old = simulateThermal(b, [], { ...quiet, model: '2d' }, undefined, hm), strong = simulateThermal(b, [], { ...quiet, zCouple: 1e5 }, undefined, hm)
  let d = 0; for (let i = 0; i < old.steady.length; i++) if (old.inside[i]) d = Math.max(d, Math.abs(strong.steady[i] - old.steady[i]))
  const rise = old.steadyMax - old.ambientEff
  console.log(`  gleiche Belegung oben/unten: 2D ${old.steadyMax.toFixed(3)} °C, Lagen ×1e5 ${strong.steadyMax.toFixed(3)} °C, größte Abweichung ${d.toFixed(4)} K`)
  ok(d < 0.02 * rise, `gleiche Belegung: Abweichung unter 2 % der Erwärmung (${d.toFixed(4)} K von ${rise.toFixed(1)} K)`)
}
{
  // echte Platine: Bahnen oben und unten liegen in verschiedenen Zellen. Das 2D-Modell mittelt den Leitwert zwischen zwei
  // Zellen aus der Summe aller Lagen (Kupfer oben in der einen, unten in der anderen Zelle „verbindet" sich), das
  // Lagenmodell je Feld – auch bei unendlicher z-Kopplung bleibt daher an solchen Übergängen ein kleiner Unterschied.
  const board = importBoard('demo.kicad_pcb', new TextEncoder().encode(demoKicadPcb()))
  const powers = [{ ref: 'Q1', power: 1.2 }, { ref: 'Q2', power: 1.2 }, { ref: 'R1', power: 0.9 }, { ref: 'U2', power: 0.7, ra: 60 }, { ref: 'U1', power: 0.15 }]
  const st: ThermalSettings = { ...defaultThermalSettings, frames: 10 }
  const old = simulateThermal(board, powers, { ...st, model: '2d' })
  const strong = simulateThermal(board, powers, { ...st, zCouple: 1e5 })
  const normal = simulateThermal(board, powers, st)
  let dMax = 0
  for (let i = 0; i < old.steady.length; i++) if (old.inside[i]) dMax = Math.max(dMax, Math.abs(strong.steady[i] - old.steady[i]))
  const rise = old.steadyMax - old.ambientEff
  const parts = old.parts.map((p, i) => Math.abs(strong.parts[i].steadyJunction - p.steadyJunction))
  const s3 = simulateThermal(board, powers, { ...st, zCouple: 1e3 })
  console.log(`  Demo, 2D: max ${old.steadyMax.toFixed(2)} °C · Lagen, Kopplung ×1e5: ${strong.steadyMax.toFixed(2)} °C (×1e3: ${s3.steadyMax.toFixed(2)} °C; größte Abweichung je Zelle ${dMax.toFixed(3)} K, Bauteile ${Math.max(...parts).toFixed(3)} K) · Lagen normal: ${normal.steadyMax.toFixed(2)} °C`)
  ok(Math.abs(strong.steadyMax - old.steadyMax) < 0.02 * rise && Math.max(...parts) < 0.02 * rise, `Höchstwert und Sperrschichten auf 2 % der Erwärmung wie im 2D-Modell (${Math.abs(strong.steadyMax - old.steadyMax).toFixed(2)} / ${Math.max(...parts).toFixed(2)} K von ${rise.toFixed(1)} K)`)
  ok(dMax < 0.05 * rise, `jede Zelle auf 5 % der Erwärmung (${dMax.toFixed(2)} K, an Kupferübergängen oben/unten)`)
  ok(Math.abs(s3.steadyMax - old.steadyMax) > Math.abs(strong.steadyMax - old.steadyMax) && Math.abs(s3.steadyMax - strong.steadyMax) < 0.01 * rise,
    `stärkere Kopplung nähert sich dem 2D-Modell (×1e3: ${(s3.steadyMax - old.steadyMax).toFixed(2)} K, ×1e5: ${(strong.steadyMax - old.steadyMax).toFixed(2)} K Unterschied)`)
  ok(normal.steadyMax >= old.steadyMax - 0.01, 'getrennte Lagen sind nie kühler als das 2D-Modell (Bauteile oben, Wärme muss durch das FR4)')
  const q1 = normal.parts.find(p => p.ref === 'Q1')!
  console.log(`  Q1 (${q1.viasUnder} Vias darunter): oben ${q1.steadyBoard.toFixed(1)} °C, unten ${q1.steadyOther.toFixed(1)} °C`)
  ok(q1.side === 'top' && q1.steadyBoard > q1.steadyOther, 'Bestückungsseite unter Q1 wärmer als die Gegenseite')
}

console.log('=== Mehrlagen: jede Innenlage mit eigenem Feld')
{
  const zones = [{ layer: 'In1.Cu', net: 1, polys: [square(1, 1, 19, 19)], filled: true }]
  const b = mkBoard({ copperLayers: ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu'], copperThickness: { 'F.Cu': 0.035, 'In1.Cu': 0.0152, 'In2.Cu': 0.0152, 'B.Cu': 0.035 }, zones, vias: [via(10, 10), via(11, 10)] })
  const r = simulateThermal(b, [], quiet, undefined, [source(0.5, 9.5, 9.5, 10.5, 10.5)])
  const f = thermalFields(b)
  console.log(`  Felder ${r.fields.map(x => `${x.name} (${x.layers.join('+')})`).join(', ')}, Abstände ${f.gaps.map(x => x.toFixed(3)).join(' / ')} mm`)
  const t = r.layerSteady.map(x => atXY(r, x, 10, 10))
  ok(r.fields.length === 4 && t.every((v, i) => i === 0 || v < t[i - 1]) && r.fields[1].name === 'Innenlage 1', `Temperatur fällt von oben über die Innenlagen nach unten (${t.map(x => x.toFixed(2)).join(' → ')} °C)`)
  const diel = stackupOf(b).diel.reduce((a, x) => a + x.h, 0)
  ok(Math.abs(f.share.reduce((a, x) => a + x, 0) - 1) < 1e-12 && Math.abs(f.gaps.reduce((a, x) => a + x, 0) - diel) < 1e-9, `FR4-Anteile summieren sich zu 1, Abstände zusammen = Dielektrikum des Lagenaufbaus (${diel.toFixed(4)} mm)`)
}

{
  // fertiges Loch 0,3 mm, Wand 18 µm außen: π·(0,3 + 0,018)·0,018 = 0,017983 mm²; Strom- und Wärmerechnung nehmen denselben Querschnitt
  ok(Math.abs(barrelArea(0.3, 0.018) - 0.017983) < 1e-6 && Math.abs(barrelArea(0.3, 0.018) - barrelCopper(0.3, 0.018)) < 1e-12 && barrelArea(0, 0.018) === 0 && barrelArea(0.3, 0) === 0, 'Querschnitt der Hülse: fertiges Loch, Wand außen, überall gleich')
}
console.log(failed ? `\n${failed} Test(s) fehlgeschlagen` : '\nAlle Tests bestanden')
process.exit(failed ? 1 : 0)
