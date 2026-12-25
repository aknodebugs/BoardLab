// Strom und Erwärmung gemeinsam gerechnet, gegen geschlossene Lösungen:  npx tsx tests/coupled.ts
import type { Board, Footprint, Pad, Vec2 } from '../src/core/model'
import type { CurrentTerminal } from '../src/core/current/solver'
import { heatMapsOf, simulateCoupled, tempIn, trackHeat } from '../src/core/current/coupled'
import { trackFlows } from '../src/core/current/flow'
import { ipc2152Rise, ipc2221Current, ipc2221Limits, ipc2221Width } from '../src/core/checks'
import { trackCalc } from '../src/core/calc/trace'
import { barrelCopper } from '../src/core/current/barrel'
import { viaCurrent } from '../src/core/current/ampacity'
import { ALPHA_CU_20, RHO_CU_20, rhoCu } from '../src/core/calc/copper'
import { defaultThermalSettings, K_FR4_Z } from '../src/core/thermal/solver'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FAIL '} ${m}`); if (!c) failed++ }
const cmp = (what: string, got: number, exp: number, tol: number, unit: string) => {
  const d = (got / exp - 1) * 100
  ok(Math.abs(d) <= tol, `${what}: ${got.toFixed(3)} ${unit}, Soll ${exp.toFixed(3)} ${unit} (${d >= 0 ? '+' : ''}${d.toFixed(2)} %, erlaubt ${tol} %)`)
}
const pad = (at: Vec2, size: Vec2, layers = ['F.Cu']): Pad => ({ num: '1', type: 'smd', shape: 'rect', at, local: at, rot: 0, size, rratio: 0, layers, net: 1 })
const fp = (ref: string, pads: Pad[]): Footprint => ({ ref, value: '', lib: '', at: { x: 0, y: 0 }, rot: 0, side: 'top', pads, graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: false })
const rect = (x0: number, y0: number, x1: number, y1: number): Vec2[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]
const mk = (W: number, H: number, p: Partial<Board>): Board => ({
  name: 't', source: 'boardlab', thickness: 1.6, copperLayers: ['F.Cu', 'B.Cu'], copperThickness: { 'F.Cu': 0.035, 'B.Cu': 0.035 },
  outline: [rect(0, 0, W, H)], bbox: { minX: 0, minY: 0, maxX: W, maxY: H }, graphics: [], texts: [], tracks: [], vias: [], zones: [], footprints: [], nets: ['', 'N', 'GND'], warnings: [], ...p
})
const AB = (current: number): Record<string, CurrentTerminal[]> => ({ N: [{ ref: 'A', pad: '1', role: 'source', current: 0 }, { ref: 'B', pad: '1', role: 'load', current }] })
const SC = { maxCells: 20000, copperTemp: 40 }

console.log('Streifen über die ganze Platine: T = Tu + P/(h·A), P = I²·R20·(1 + α·(T − 20))')
{
  // Gleichmäßiger Strom, gleichmäßiger Wärmeübergang h je Seite (fest vorgegeben, Kanten 0): in der Ebene überall dieselbe Temperatur, geschlossen lösbar:
  // ΔT = q·(1 + α·(Tu − 20))/(1 − α·q) mit q = I²·R20/(G·A); G = h oben + (1/h + d/λ) unten, denn geheizt wird die Oberseite
  const W = 100, H = 20, h = 12, I = 30, Tu = 25, G = h + 1 / (1 / h + 1.53e-3 / K_FR4_Z)
  const b = mk(W, H, { zones: [{ layer: 'F.Cu', net: 1, polys: [rect(0, 0, W, H)], filled: true }], footprints: [fp('A', [pad({ x: 0.2, y: H / 2 }, { x: 0.4, y: H })]), fp('B', [pad({ x: W - 0.2, y: H / 2 }, { x: 0.4, y: H })])] })
  const T = { ...defaultThermalSettings, ambient: Tu, film: { top: h, bottom: h, edge: 0 } }
  const R20 = RHO_CU_20 * W * 1e-3 / (H * 0.035 * 1e-6), exact = (I: number) => { const q = I * I * R20 / (G * W * H * 1e-6); return q * (1 + ALPHA_CU_20 * (Tu - 20)) / (1 - ALPHA_CU_20 * q) }
  const c = simulateCoupled(b, AB(I), ['N'], [], SC, T), r = c.results[0]
  cmp(`Erwärmung bei ${I} A (${c.rounds} Runden, letzte Änderung ${c.change.toFixed(2)} K)`, c.thermal.steadyMax - Tu, exact(I), 1.5, 'K')
  ok(c.converged && c.change < 0.5 && c.temps.length === 1 && Math.abs(c.temps[0].mean - c.thermal.steadyMax) < 2, `Endzustand gefunden, Kupfer im Mittel ${c.temps[0].mean.toFixed(1)} °C`)
  cmp('  Abfall mit dem Widerstand bei dieser Temperatur', r.loads[0].drop * 1e3, I * R20 * (rhoCu(Tu + exact(I)) / RHO_CU_20) * (W - 0.8 + 2 * 0.127) / W * 1e3, 1, 'mV')
  ok(!r.basis!.inputs!.some(i => /40 °C/.test(i.value)) && r.basis!.inputs!.some(i => i.name === 'Kupfertemperatur' && i.trust === 'gerechnet'), 'keine angenommenen 40 °C mehr: Kupfertemperatur ist gerechnet')
  // ohne Rückwirkung gerechnet läge die Erwärmung deutlich daneben
  const alone = I * I * R20 / (G * W * H * 1e-6)
  ok(exact(I) > 1.2 * alone, `Rückwirkung macht ${((exact(I) / alone - 1) * 100).toFixed(0)} % aus`)
  ok(c.basis.lo! < Tu + exact(I) && c.basis.hi! > Tu + exact(I), `Bereich ${c.basis.lo!.toFixed(0)} … ${c.basis.hi!.toFixed(0)} °C enthält die exakte Lösung`)
  // Grenzstrom: α·q = 1. Knapp darüber gibt es keinen Endzustand
  const Ik = Math.sqrt(G * W * H * 1e-6 / (ALPHA_CU_20 * R20)), z = simulateCoupled(b, AB(Ik * 1.05), ['N'], [], { ...SC, maxCells: 5000 }, T)
  ok(!z.converged && z.warnings.length === 1 && /Kein Endzustand/.test(z.warnings[0]) && z.basis.hi === undefined, `über dem Grenzstrom ${Ik.toFixed(1)} A: kein Endzustand gemeldet (nach ${z.rounds} Runden)`)
}

console.log('Zwei Lagen, Bauteilwärme: kein Strom, der sich nicht auswirkt')
{
  const W = 60, H = 30, tr = (layer: string, y: number) => ({ layer, a: { x: 5, y }, b: { x: 55, y }, w: 1, net: 1 })
  const b = mk(W, H, { tracks: [tr('F.Cu', 15)], footprints: [fp('A', [pad({ x: 5, y: 15 }, { x: 2, y: 2 })]), fp('B', [pad({ x: 55, y: 15 }, { x: 2, y: 2 })]), { ...fp('U1', [{ ...pad({ x: 30, y: 20 }, { x: 5, y: 5 }), net: 2 }]) }] })
  const cold = simulateCoupled(b, AB(2), ['N'], [], SC), hot = simulateCoupled(b, AB(2), ['N'], [{ ref: 'U1', power: 1.5 }], SC)
  const f = (c: typeof hot) => trackHeat(b, trackFlows(b, c.results), c)[0], a = f(cold), z = f(hot)
  ok(cold.partsOnly === undefined && !!cold.basis.inputs!.some(i => i.trust === 'fehlt' && i.ask), 'ohne Bauteilleistungen: Rückfrage statt stiller Annahme')
  ok(z.riseBoard > a.riseBoard + 20 && Math.abs(z.riseAmps - a.riseAmps) < 0.25 * a.riseAmps + 1, `1,5 W daneben: Bahn ${a.riseBoard.toFixed(1)} → ${z.riseBoard.toFixed(1)} K, davon durch Strom ${a.riseAmps.toFixed(1)} → ${z.riseAmps.toFixed(1)} K`)
  ok(hot.results[0].loads[0].drop > cold.results[0].loads[0].drop * 1.05, `Abfall steigt mit der Wärme des Bauteils: ${(cold.results[0].loads[0].drop * 1e3).toFixed(1)} → ${(hot.results[0].loads[0].drop * 1e3).toFixed(1)} mV`)
  ok(z.basis.lo! < z.riseBoard && z.basis.hi! > z.riseBoard && /IPC-2221/.test(z.basis.method) && z.basis.limits!.length >= 2, 'Bereich, Normwert und Erklärung stehen in der Grundlage')
  const at = tempIn(hot.thermal); ok(at('F.Cu', 30, 20) > at('F.Cu', 5, 5) && at('F.Cu', -50, -50) < at('F.Cu', 30, 20), 'Temperatur je Stelle')
  ok(Math.abs(heatMapsOf(hot.results).reduce((s, m) => s + m.data.reduce((x, y) => x + y, 0), 0) / hot.results[0].power - 1) < 1e-4, 'ganze Stromwärme geht in die Wärmerechnung')
}

console.log('IPC-2221: Formel, Gültigkeit, Vergleich mit der Wärmerechnung')
{
  // Handrechnung: 1 mm × 35 µm = 39,370 mil · 1,37795 mil = 54,250 mil²; 54,250^0,725 = 18,085; 10^0,44 = 2,7542; · 0,048 = 2,391 A
  cmp('1 mm, 35 µm, 10 K außen', ipc2221Current(1, 0.035), 2.391, 0.05, 'A')
  ok(Math.abs(ipc2221Current(1, 0.035, 10, false) / ipc2221Current(1, 0.035) - 0.5) < 1e-12, 'innen genau der halbe Strom')
  ok(!ipc2221Limits(3, 1, 0.035, 10).length && !ipc2221Limits(35, 10.16, 0.105, 100).length && ipc2221Limits(40, 12, 0.14, 120).length === 4 && ipc2221Limits(1, 1, 0.035, 3).length === 1, 'Grenzen 35 A, 10,2 mm, 105 µm, 10 … 100 K')
  ok(trackCalc({ current: 45, t: 0.035, outer: true }).basis!.limits!.some(l => /35 A/.test(l)) && ipc2221Width(45, 0.035) > 10.16, '45 A: Rechner nennt die überschrittene Grenze')
  // Unabhängige Gegenprobe der gekoppelten Rechnung: D. Brooks, J. Adam, „Trace Currents and Temperatures Revisited" (PCD&F, Juni 2015):
  // Ausgleichsformel zu den Messungen der IPC-2152 (Gl. 5) und Vergleichsrechnung 200 mil, 1 oz, 6 Zoll, 15 A mit Kupfer auf der Gegenseite
  // der 63-mil-Platine: 47,9 K. Breite der Messplatte dort nicht genannt, hier 76 mm; Umgebung 20 °C.
  cmp('Ausgleichsformel IPC-2152: 200 mil, 2 oz, 12 A', ipc2152Rise(12, 5.08, 2.7 * 0.0254), 24.9, 5, 'K')
  const run = (mil: number, I: number, plane: boolean) => {
    const w = mil * 0.0254, W = 172, H = 76, y = 38, q = mk(W, H, { copperThickness: { 'F.Cu': 0.0343, 'B.Cu': 0.0343 }, tracks: [{ layer: 'F.Cu', a: { x: 10, y }, b: { x: 162, y }, w, net: 1 }], zones: plane ? [{ layer: 'B.Cu', net: 2, polys: [rect(0, 0, W, H)], filled: true }] : [], footprints: [fp('A', [pad({ x: 10, y }, { x: w, y: w })]), fp('B', [pad({ x: 162, y }, { x: w, y: w })])] })
    const c = simulateCoupled(q, AB(I), ['N'], [], { ...SC, maxCells: 5000 }, { ...defaultThermalSettings, ambient: 20, maxCells: 30000 }); return trackHeat(q, trackFlows(q, c.results), c)[0]
  }
  for (const [mil, I] of [[20, 2], [100, 7], [200, 15]]) {
    const n = run(mil, I, false), e = ipc2152Rise(I, mil * 0.0254, 0.0343)
    ok(n.basis.lo! < e && n.basis.hi! > e && Math.abs(n.riseBoard / e - 1) < 0.25, `${mil} mil, ${I} A ohne Kupfer darunter: gerechnet ${n.riseBoard.toFixed(1)} K (${n.basis.lo!.toFixed(0)} … ${n.basis.hi!.toFixed(0)}), IPC-2152 ${e.toFixed(1)} K (${((n.riseBoard / e - 1) * 100).toFixed(0)} %), IPC-2221 ${n.rise.toFixed(1)} K`)
  }
  const p = run(200, 15, true)
  ok(p.basis.lo! < 47.9 && p.basis.hi! > 47.9 && Math.abs(p.riseBoard / 47.9 - 1) < 0.3, `200 mil, 15 A über einer Fläche auf der Gegenseite: ${p.riseBoard.toFixed(1)} K (${p.basis.lo!.toFixed(0)} … ${p.basis.hi!.toFixed(0)}), Brooks/Adam 47,9 K, IPC-2221 ${p.rise.toFixed(1)} K`)
  const wide = trackCalc({ current: 12, t: 0.07, outer: true })
  ok(wide.rise2152! > 20 && wide.basis!.limits!.some(l => /IPC-2152/.test(l)) && trackCalc({ current: 12, t: 0.07, outer: false }).rise2152 === undefined, `12 A, 70 µm: ${wide.width.toFixed(1)} mm nach IPC-2221 für 10 K, ohne Fläche darunter laut IPC-2152 ${wide.rise2152!.toFixed(0)} K – steht dabei`)
  // Hülse eines Vias: Enden auf gleicher Temperatur, Wärme gleichmäßig in der Wand → Mitte höchstens P·L/(8·λ·A) wärmer
  const A = barrelCopper(0.3, 0.018) * 1e-6, L = 1.6e-3, I = viaCurrent(0.3), dT = I * I * RHO_CU_20 * L / A * L / (8 * 385 * A)
  ok(dT < 0.3, `Via 0,3 mm bei ${I.toFixed(2)} A: Hülse in der Mitte nur ${dT.toFixed(2)} K wärmer als ihre Enden`)
}
console.log(failed ? `\n${failed} Test(s) fehlgeschlagen` : '\nStrom und Erwärmung gemeinsam: alles in Ordnung')
process.exit(failed ? 1 : 0)
