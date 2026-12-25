// Stromlöser gegen Handrechnungen prüfen:  npx tsx tests/current.ts [datei.PcbDoc netz quelle last strom]
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import type { Board, Footprint, Pad } from '../src/core/model'
import { simulateCurrent, defaultCurrentSettings, estimateCurrentSeconds, currentGrid } from '../src/core/current/solver'
import { importKicadPcb } from '../src/core/kicad/importPcb'
import { importBoard } from '../src/core/importBoard'
import { demoKicadPcb } from '../src/core/demo'
import { rulesOf, viaPlatingOf } from '../src/core/rules'
import { barrelCopper } from '../src/core/current/barrel'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FAIL '} ${m}`); if (!c) failed++ }
const RS = 1 / 58e6 / 35e-6 * 1e3 // mΩ je Quadrat bei 20 °C, 35 µm (IEC 60028)
const S20 = { ...defaultCurrentSettings, copperTemp: 20 }

const pad = (num: string, x: number, y: number, layers: string[], size = 1, drill?: number): Pad =>
  ({ num, type: drill ? 'thru' : 'smd', shape: 'rect', at: { x, y }, local: { x, y }, rot: 0, size: { x: size, y: size }, rratio: 0, layers, net: 1, drill: drill ? { d: drill } : undefined })
const fpOf = (ref: string, pads: Pad[]): Footprint => ({ ref, value: '', lib: '', at: { x: 0, y: 0 }, rot: 0, side: 'top', pads, graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: false })
const mkBoard = (p: Partial<Board>): Board => ({
  name: 't', source: 'boardlab', thickness: 1.6, copperLayers: ['F.Cu', 'B.Cu'], copperThickness: { 'F.Cu': 0.035, 'B.Cu': 0.035 },
  outline: [[{ x: -5, y: -5 }, { x: 60, y: -5 }, { x: 60, y: 10 }, { x: -5, y: 10 }]], bbox: { minX: -5, minY: -5, maxX: 60, maxY: 10 },
  graphics: [], texts: [], tracks: [], vias: [], zones: [], footprints: [], nets: ['', 'N'], warnings: [], ...p
})
const T = [{ ref: 'A', pad: '1', role: 'source' as const, current: 0 }, { ref: 'B', pad: '1', role: 'load' as const, current: 2 }]

// 1) gerade Leiterbahn 50 × 1 mm: R = Rs · L/W
{
  const b = mkBoard({ tracks: [{ layer: 'F.Cu', a: { x: 0, y: 0 }, b: { x: 50, y: 0 }, w: 1, net: 1 }], footprints: [fpOf('A', [pad('1', 0, 0, ['F.Cu'])]), fpOf('B', [pad('1', 50, 0, ['F.Cu'])])] })
  const r = simulateCurrent(b, 'N', T, S20)
  const exp = RS * 49.3 // zwischen den Pad-Schwerpunkten abzüglich Einspeisefläche
  console.log(`Gerade Bahn: ${(r.loads[0].resistance * 1e3).toFixed(2)} mΩ (Handrechnung ≈ ${exp.toFixed(2)} mΩ), J max ${r.maxJ.toFixed(1)} A/mm² (soll 2 A / 0,035 mm² = 57,1), ${r.cells} Zellen, ${r.iterations} Iterationen, ${r.ms} ms`)
  ok(Math.abs(r.loads[0].resistance * 1e3 / exp - 1) < 0.04, 'Widerstand der geraden Bahn auf 4 % genau')
  const mid = r.layers[0].j[Math.floor(r.ny / 2) * r.nx + Math.floor(r.nx / 2)]
  ok(Math.abs(mid / 57.14 - 1) < 0.03, `Stromdichte in Bahnmitte ${mid.toFixed(1)} A/mm²`)
  ok(Math.abs(r.power - 4 * r.loads[0].resistance) < 1e-9 && Math.abs(Array.from(r.heat).reduce((s, v) => s + v, 0) - r.power) < 1e-6, `Verlustleistung I²R = ${(r.power * 1e3).toFixed(1)} mW, Wärmekarte summiert sich dazu`)
}
// 2) schmale Bahn 0,15 mm bei grobem Raster: Skalierung muss den Widerstand erhalten
{
  const b = mkBoard({ tracks: [{ layer: 'F.Cu', a: { x: 0, y: 0 }, b: { x: 50, y: 0 }, w: 0.15, net: 1 }], footprints: [fpOf('A', [pad('1', 0, 0, ['F.Cu'])]), fpOf('B', [pad('1', 50, 0, ['F.Cu'])])] })
  const r = simulateCurrent({ ...b, zones: [{ layer: 'F.Cu', net: 1, polys: [[{ x: 50, y: -40 }, { x: 90, y: -40 }, { x: 90, y: 40 }, { x: 50, y: 40 }]], filled: true }] }, 'N', T, { ...S20, maxCells: 12000 })
  const exp = RS * 49 / 0.15
  console.log(`Schmale Bahn (Raster ${r.dx.toFixed(2)} mm > Bahnbreite): ${(r.loads[0].resistance * 1e3).toFixed(1)} mΩ (Handrechnung ≈ ${exp.toFixed(1)} mΩ), J max ${r.maxJ.toFixed(0)} A/mm² (soll 381)`)
  ok(r.dx > 0.15 && Math.abs(r.loads[0].resistance * 1e3 / exp - 1) < 0.06, 'Widerstand schmaler Bahn trotz grobem Raster auf 6 % genau')
  const jm = Math.max(...Array.from(r.layers[0].j.subarray(0, r.nx * r.ny)).filter((_, c) => (c % r.nx) > r.nx * 0.2 && (c % r.nx) < r.nx * 0.4))
  ok(Math.abs(jm / 381 - 1) < 0.12, `Stromdichte der schmalen Bahn korrekt zurückgerechnet (${jm.toFixed(0)} A/mm²)`)
}
// 3) Lagenwechsel über ein Via: zwei 25-mm-Stücke + Via-Widerstand
{
  const b = mkBoard({
    tracks: [{ layer: 'F.Cu', a: { x: 0, y: 0 }, b: { x: 25, y: 0 }, w: 1, net: 1 }, { layer: 'B.Cu', a: { x: 25, y: 0 }, b: { x: 50, y: 0 }, w: 1, net: 1 }],
    vias: [{ at: { x: 25, y: 0 }, d: 0.8, drill: 0.4, net: 1 }],
    footprints: [fpOf('A', [pad('1', 0, 0, ['F.Cu'])]), fpOf('B', [pad('1', 50, 0, ['B.Cu'])])]
  })
  const r = simulateCurrent(b, 'N', T, S20)
  // Hülse aus den Regeln (JLCPCB-Mittelwert 18 µm), Kupferwand um das fertige 0,4-mm-Loch, Mitte bis Mitte Kupfer 1,565 mm
  const t = viaPlatingOf(b).mm
  const via = 1 / 58e6 * 1.565e-3 / (barrelCopper(0.4, t) * 1e-6) * 1e3
  console.log(`Über Via: ${(r.loads[0].resistance * 1e3).toFixed(2)} mΩ (Bahn ≈ ${(RS * 49.3).toFixed(2)} + Via ${via.toFixed(2)} mΩ bei ${t * 1000} µm Hülse + Einschnürung)`)
  ok(t === 0.018 && r.plating === t, 'Hülsendicke 18 µm aus dem Fertigungsprofil')
  ok(r.loads[0].resistance * 1e3 > RS * 49.3 + via * 0.8 && r.loads[0].resistance * 1e3 < RS * 49.3 + via + 1.2, 'Via-Widerstand geht plausibel ein')
  // Strom je Via: der ganze Laststrom fließt durch die Hülse; Verlust I²·R_Hülse
  const v = r.vias.find(x => x.kind === 'via')!
  console.log(`  Strom im Via ${v.amps.toFixed(4)} A, Verlust ${(v.power * 1e3).toFixed(3)} mW (Handrechnung ${(4 * via).toFixed(3)} mW)`)
  ok(r.vias.length === 1 && Math.abs(v.amps - 2) < 1e-3 && Math.abs(v.power * 1e3 / (4 * via) - 1) < 2e-3, 'Strom je Via = Laststrom (2 A), Verlust = I²R der Hülse')
  const heatSum = r.layers.reduce((a, l) => a + Array.from(l.heat!).reduce((x, y) => x + y, 0), 0)
  ok(Math.abs(heatSum - r.power) < 1e-6 * Math.max(1, r.power) * 10, `Wärme je Lage summiert sich zur Verlustleistung (${(heatSum * 1e3).toFixed(2)} von ${(r.power * 1e3).toFixed(2)} mW)`)
  // dicke Hülse aus der Regel: weniger Widerstand
  const thick = simulateCurrent({ ...b, rules: { ...rulesOf(b), viaPlating: 0.035 } }, 'N', T, S20)
  ok(thick.plating === 0.035 && thick.loads[0].resistance < r.loads[0].resistance, 'eigene Hülsendicke (Regel viaPlating) senkt den Widerstand')
}
// 3b) Via-Feld: neun Vias parallel teilen sich den Strom
{
  const vias = Array.from({ length: 9 }, (_, k) => ({ at: { x: 24 + (k % 3), y: -1 + Math.floor(k / 3) }, d: 0.6, drill: 0.3, net: 1 }))
  const b = mkBoard({
    zones: [{ layer: 'F.Cu', net: 1, polys: [[{ x: 0, y: -3 }, { x: 26, y: -3 }, { x: 26, y: 3 }, { x: 0, y: 3 }]], filled: true }, { layer: 'B.Cu', net: 1, polys: [[{ x: 23, y: -3 }, { x: 50, y: -3 }, { x: 50, y: 3 }, { x: 23, y: 3 }]], filled: true }],
    vias, footprints: [fpOf('A', [pad('1', 1, 0, ['F.Cu'])]), fpOf('B', [pad('1', 49, 0, ['B.Cu'])])]
  })
  const r = simulateCurrent(b, 'N', [T[0], { ...T[1], current: 9 }], S20)
  const sum = r.vias.reduce((a, v) => a + v.amps, 0), mx = Math.max(...r.vias.map(v => v.amps)), mn = Math.min(...r.vias.map(v => v.amps))
  console.log(`Via-Feld 3×3, 9 A: Summe ${sum.toFixed(3)} A, je Via ${mn.toFixed(2)} … ${mx.toFixed(2)} A`)
  ok(r.vias.length === 9 && Math.abs(sum - 9) < 0.01, 'Ströme der Vias summieren sich zum Laststrom')
  ok(mx < 9 / 2 && mx > 1, 'kein Via trägt den vollen Netzstrom (Feld teilt auf)')
  const noVia = simulateCurrent({ ...b, vias: [] }, 'N', T, S20)
  ok(!noVia.loads[0].connected && noVia.warnings.some(w => /nicht über Kupfer/.test(w)), 'fehlende Verbindung wird erkannt statt falsch gerechnet')
}
// 4) zwei parallele Bahnen: Strom teilt sich nach Leitwert
{
  const b = mkBoard({
    tracks: [{ layer: 'F.Cu', a: { x: 0, y: 0 }, b: { x: 50, y: 0 }, w: 1, net: 1 }, { layer: 'F.Cu', a: { x: 0, y: 0 }, b: { x: 0, y: 4 }, w: 1, net: 1 }, { layer: 'F.Cu', a: { x: 0, y: 4 }, b: { x: 50, y: 4 }, w: 1, net: 1 }, { layer: 'F.Cu', a: { x: 50, y: 4 }, b: { x: 50, y: 0 }, w: 1, net: 1 }],
    footprints: [fpOf('A', [pad('1', 0, 0, ['F.Cu'])]), fpOf('B', [pad('1', 50, 0, ['F.Cu'])])]
  })
  const r = simulateCurrent(b, 'N', T, S20)
  const R1 = RS * 49.3, R2 = RS * 57.3, par = R1 * R2 / (R1 + R2)
  console.log(`Parallelpfad: ${(r.loads[0].resistance * 1e3).toFixed(2)} mΩ (Handrechnung ≈ ${par.toFixed(2)} mΩ)`)
  ok(Math.abs(r.loads[0].resistance * 1e3 / par - 1) < 0.06, 'Parallelschaltung auf 6 % genau')
}
// 5) Demo-Platine: Motorstrang
{
  const demo = importKicadPcb(demoKicadPcb(), 'Demo')
  const r = simulateCurrent(demo, 'MOTA', [{ ref: 'Q1', pad: '2', role: 'source', current: 0 }, { ref: 'J5', pad: '2', role: 'load', current: 10 }])
  console.log(`Demo MOTA 10 A: ${(r.loads[0].drop * 1e3).toFixed(0)} mV Abfall, ${(r.loads[0].resistance * 1e3).toFixed(1)} mΩ, ${r.power.toFixed(2)} W, J max ${r.maxJ.toFixed(0)} A/mm² auf ${r.maxJLayer}, ${r.cells} Zellen, ${r.iterations} It., ${r.ms} ms (geschätzt ${estimateCurrentSeconds(r.cells, r.nx, r.ny).toFixed(1)} s)`)
  ok(r.loads[0].resistance * 1e3 > 5 && r.loads[0].resistance * 1e3 < 15, 'Demo-Motorstrang im erwarteten Bereich (≈ 6–13 mΩ, je nach Wegführung)')
  ok(r.warnings.length === 0, 'keine Warnungen: ' + r.warnings.join(' | '))
  // Alle Netze auf sehr grobem Raster (geteilte Zellen an Wärmefallen und dicht liegenden Bahnen): gleiche Verbindungen, Löser läuft
  let nets = 0, bad = ''
  for (let n = 1; n < demo.nets.length; n++) {
    const pads = demo.footprints.flatMap(f => f.pads.filter(p => p.net === n && p.num).map(p => ({ ref: f.ref, pad: p.num })))
    if (pads.length < 2) continue
    const t = [{ ...pads[0], role: 'source' as const, current: 0 }, ...pads.slice(1).map(p => ({ ...p, role: 'load' as const, current: 0.1 }))], run = (maxCells: number) => simulateCurrent(demo, demo.nets[n], t, { ...S20, maxCells, gridCheck: false })
    const fine = run(20000); nets++
    for (const c of [150, 600, 2500]) { const g = run(c); if (!(g.residual < 1e-6) || !(g.maxDrop > 0) || g.loads.some((l, i) => l.connected !== fine.loads[i].connected)) bad += ` ${demo.nets[n]}@${g.dx.toFixed(2)}` }
  }
  ok(nets > 5 && !bad, `${nets} Netze der Demo auf grobem Raster: gleiche Verbindungen wie fein${bad}`)
}
// optional: echtes Board
const [file, net, src, load, amps] = process.argv.slice(2)
if (file) {
  const b = importBoard(basename(file), new Uint8Array(readFileSync(file)))
  if (!net) {
    console.log('\nNetze:', b.nets.filter(Boolean).map(n => { const g = currentGrid(b, b.nets.indexOf(n), 70000); return `${n}(${b.footprints.flatMap(f => f.pads.filter(p => b.nets[p.net] === n).map(p => f.ref + '.' + p.num)).join(',')})${g ? '' : ' –'}` }).join('\n  '))
  } else {
    const [sr, sp] = src.split('.'), [lr, lp] = load.split('.')
    const r = simulateCurrent(b, net, [{ ref: sr, pad: sp, role: 'source', current: 0 }, { ref: lr, pad: lp, role: 'load', current: +amps }])
    console.log(`\n${basename(file)} · ${net} · ${src} → ${load} · ${amps} A: ${(r.loads[0].drop * 1e3).toFixed(1)} mV, ${(r.loads[0].resistance * 1e3).toFixed(2)} mΩ, ${r.power.toFixed(3)} W, J max ${r.maxJ.toFixed(0)} A/mm² (${r.maxJLayer} bei ${r.maxJAt.x.toFixed(1)}/${r.maxJAt.y.toFixed(1)}), Raster ${r.dx.toFixed(3)} mm, ${r.cells} Zellen, ${r.iterations} It., ${r.ms} ms`)
    for (const w of r.warnings) console.log('   Hinweis:', w)
  }
}
console.log(failed ? `\n${failed} Test(s) fehlgeschlagen` : '\nAlle Tests bestanden')
process.exit(failed ? 1 : 0)
