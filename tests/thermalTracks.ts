// Wärme einzelner Leiterbahnen und Temperaturverlauf auf der Platine gegen Messungen:  npx tsx tests/thermalTracks.ts
//
// Die Messplatten der IPC-2152 sind bekannt, daher wird genau diese Platine gerechnet und nichts angepasst:
//  Prüfverfahren IPC-TM-650 2.5.4.1A (electronics.org): Platte an den vier Ecken aufgehängt, Leiter waagrecht, ruhende Luft; gemessen wird die
//   Widerstandsänderung einer 6 Zoll langen Strecke; die Bahn selbst ist 12 Zoll lang (Brooks/Adam, „Trace Currents and Temperatures Revisited", 2015, Kap. 2)
//  Material: 1,79 mm Polyimid; FR4 der Vergleichsplatten 0,488 W/(m·K), Unterschied zwischen beiden etwa 2 % (IPC-2152, zitiert bei G. Csapody u. a., ISSE 2025,
//   real.mtak.hu/232091). Die Breite der Platte ist nicht genannt, hier 76 mm (150 mm: 1 bis 5 Punkte wärmer).
//  Sollwerte: Ausgleichsformel zu den Messungen (ipc2152Rise)
import { simulateThermal, defaultThermalSettings, K_FR4, type HeatMap, type ThermalSettings } from '../src/core/thermal/solver'
import { simulateCoupled, trackHeat } from '../src/core/current/coupled'
import { trackFlows } from '../src/core/current/flow'
import { rhoCu } from '../src/core/calc/copper'
import { ipc2152Rise } from '../src/core/checks'
import type { Board, Footprint, Pad, Track, Vec2 } from '../src/core/model'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FAIL '} ${m}`); if (!c) failed++ }
const pct = (x: number) => `${x > 0 ? '+' : ''}${(100 * x).toFixed(0)} %`
const mk = (W: number, H: number, t: number, cu: number, tracks: Track[], footprints: Footprint[] = []): Board => ({
  name: 't', source: 'boardlab', thickness: t, copperLayers: ['F.Cu'], copperThickness: { 'F.Cu': cu }, outline: [[{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }]],
  bbox: { minX: 0, minY: 0, maxX: W, maxY: H }, graphics: [], texts: [], tracks, vias: [], zones: [], footprints, nets: ['', 'N'], warnings: []
})
const K_IPC = 0.488, MIL = 0.0254, OZ = 1.35 * MIL
/** Mittlere Erwärmung der 6-Zoll-Messstrecke; Heizleistung mit dem Widerstand bei der gefundenen Temperatur */
function track(mil: number, oz: number, I: number, t: number, set: Partial<ThermalSettings>): number {
  const w = mil * MIL, tc = oz * OZ, L = 304.8, W = L + 20, H = 76, y = H / 2, x0 = 10, b = mk(W, H, t, tc, [{ layer: 'F.Cu', a: { x: x0, y }, b: { x: x0 + L, y }, w, net: 1 }])
  const ny = Math.max(1, Math.round(w / 0.25)), h = w / ny, nx = Math.round(L / h)
  let T = 40
  for (let k = 0; k < 8; k++) {
    const P = I * I * rhoCu(T) * L * 1e-3 / (w * tc * 1e-6), hm: HeatMap = { ox: x0, oy: y - w / 2, dx: h, nx, ny, layer: 'F.Cu', data: new Float32Array(nx * ny).fill(P / (nx * ny)) }
    const r = simulateThermal(b, [], { ...defaultThermalSettings, ambient: 20, frames: 1, duration: 1, gridCheck: false, maxCells: 1e9, minCell: 0.5, ...set }, undefined, [hm]), j = Math.floor((y - r.oy) / r.dx)
    let s = 0; for (let i = 0; i < 300; i++) s += r.steady[j * r.nx + Math.floor((W / 2 - 76.2 + (i + 0.5) * 0.508 - r.ox) / r.dx)] / 300
    if (Math.abs(s - T) < 0.05) return s - 20
    T = s
  }
  return T - 20
}
const CASES: [number, number, number][] = [[20, 1, 2], [100, 1, 7], [200, 1, 15], [20, 2, 3], [100, 2, 8], [200, 2, 12]]
console.log('IPC-2152, einzelne Bahn außen ohne Kupfer darunter')
const dev = CASES.map(([m, oz, I]) => { const e = ipc2152Rise(I, m * MIL, oz * OZ), g = track(m, oz, I, 1.79, { kFr4: K_IPC }); console.log(`      ${m} mil, ${oz} oz, ${I} A: gemessen ${e.toFixed(1)} K, gerechnet ${g.toFixed(1)} K (${pct(g / e - 1)})`); return g / e - 1 })
ok(dev.every(d => Math.abs(d) <= 0.12) && Math.abs(dev.reduce((a, d) => a + d, 0) / dev.length) <= 0.06, `Messplatte der Norm (1,79 mm, 0,488 W/(m·K)): ${dev.map(pct).join(', ')} – ohne angepasste Größe`)
const [m0, oz0, I0] = CASES[1], ref = track(m0, oz0, I0, 1.79, { kFr4: K_IPC }), old = track(m0, oz0, I0, 1.6, { kFr4: 0.8 })
ok(old / ipc2152Rise(I0, m0 * MIL, oz0 * OZ) < 0.86, `mit dem früheren FR4-Wert 0,8: ${pct(old / ipc2152Rise(I0, m0 * MIL, oz0 * OZ) - 1)} – das war die Ursache der zu kühlen Bahnen`)
{
  // IPC-2152 (ebenda zitiert): FR4 1,50 mm 10 … 20 %, 0,965 mm 30 … 40 % wärmer als die 1,79-mm-Platte. Der Einfluss der Dicke kommt im Modell etwas zu schwach heraus.
  const a = track(m0, oz0, I0, 1.5, { kFr4: K_IPC }) / ref - 1, b = track(m0, oz0, I0, 0.965, { kFr4: K_IPC }) / ref - 1
  ok(a > 0.04 && a < 0.2 && b > 0.18 && b < 0.4 && b > a, `dünnere Platten: 1,50 mm ${pct(a)} (Norm +10 … 20 %), 0,965 mm ${pct(b)} (Norm +30 … 40 %)`)
}

console.log('So wie BoardLab es anzeigt: 1,6 mm, FR4 ohne Laminatangabe')
{
  const pad = (x: number, w: number): Pad => ({ num: '1', type: 'smd', shape: 'rect', at: { x, y: 38 }, local: { x, y: 38 }, rot: 0, size: { x: w, y: w }, rratio: 0, layers: ['F.Cu'], net: 1 })
  const fp = (ref: string, p: Pad): Footprint => ({ ref, value: '', lib: '', at: { x: 0, y: 0 }, rot: 0, side: 'top', pads: [p], graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: false })
  for (const [mil, I] of [[5, 0.9], [20, 2], [100, 7], [200, 15]]) {
    const w = mil * MIL, a: Vec2 = { x: 10, y: 38 }, z: Vec2 = { x: 162, y: 38 }, b = mk(172, 76, 1.6, OZ, [{ layer: 'F.Cu', a, b: z, w, net: 1 }], [fp('A', pad(10, w)), fp('B', pad(162, w))])
    const c = simulateCoupled(b, { N: [{ ref: 'A', pad: '1', role: 'source', current: 0 }, { ref: 'B', pad: '1', role: 'load', current: I }] }, ['N'], [], { maxCells: 5000, copperTemp: 40 }, { ...defaultThermalSettings, ambient: 20, maxCells: 30000 })
    const h = trackHeat(b, trackFlows(b, c.results), c)[0], e = ipc2152Rise(I, w, OZ), d = h.riseBoard / e - 1
    ok(Math.abs(d) <= 0.17 && h.basis.lo! < e && h.basis.hi! > e, `${mil} mil, ${I} A: ${h.riseBoard.toFixed(1)} K (${h.basis.lo!.toFixed(0)} … ${h.basis.hi!.toFixed(0)}), Messung ${e.toFixed(1)} K (${pct(d)})`)
  }
}

console.log('Temperaturverlauf auf der Platine, Infrarotmessung')
{
  // Lohan u. a., THERMINIC 1999, Abb. 9: SO-8 mit 0,5 W auf 1-Lagen-Platine nach JESD51-3 (76,2 × 114,3 × 1,6 mm, Leiterbahnen 70 µm × 0,25 mm), ruhende Luft, ε 0,92.
  // Oberfläche quer über die Platine durch das Bauteil (Richtung der Anschlüsse), aus dem Bild abgelesen (± 1,5 K), Mittel beider Seiten; Luft rund 21 °C.
  // Prüft Leiten im FR4 und Kühlung ohne den Innenwiderstand des Bauteils. Dieses FR4 leitet mit 0,81 W/(m·K) (dort angesetzt, S. 4).
  const meas: [number, number][] = [[4, 69], [6, 60], [8, 54], [10, 47], [15, 37.5], [20, 31], [25, 27], [30, 24.8]]
  const pins = [-1, 1].flatMap(s => [0, 1, 2, 3].map(i => ({ x: s * 2.7, y: (i - 1.5) * 1.27 }))), C = 38.1
  const f: Footprint = { ref: 'U1', value: '', lib: 'Package_SO:SOIC-8_3.9x4.9mm_P1.27mm', at: { x: C, y: C }, rot: 0, side: 'top', graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: false,
    pads: pins.map((p, i) => ({ num: `${i + 1}`, type: 'smd', shape: 'rect', at: { x: C + p.x, y: C + p.y }, local: p, rot: 0, size: { x: 1.55, y: 0.6 }, rratio: 0, layers: ['F.Cu'], net: 1 })) }
  const b = mk(76.2, 114.3, 1.6, 0.07, pins.map(p => ({ layer: 'F.Cu', a: { x: C + p.x, y: C + p.y }, b: { x: C + Math.sign(p.x) * 26.95, y: C + p.y }, w: 0.254, net: 1 })), [f])
  const run = (k: number) => { const r = simulateThermal(b, [{ ref: 'U1', power: 0.5, rb: 90 }], { ...defaultThermalSettings, ambient: 21, emissivity: 0.92, frames: 1, duration: 1, gridCheck: false, maxCells: 1e9, minCell: 0.4, kFr4: k }), at = (x: number) => r.layerSteady[0][Math.floor((C - r.oy) / r.dx) * r.nx + Math.floor((x - r.ox) / r.dx)]; return meas.map(([d]) => (at(C + d) + at(C - d)) / 2) }
  const g = run(0.81), off = g.map((t, i) => t - meas[i][1])
  console.log(`      Abstand ${meas.map(x => x[0]).join(' / ')} mm: gemessen ${meas.map(x => x[1]).join(' / ')} °C, gerechnet ${g.map(t => t.toFixed(1)).join(' / ')} °C`)
  ok(Math.max(...off.map(Math.abs)) <= 3, `größte Abweichung ${Math.max(...off.map(Math.abs)).toFixed(1)} K bei 48 K Erwärmung neben dem Bauteil`)
  const u = run(K_FR4); ok(u.every((t, i) => t >= meas[i][1] - 3), `mit dem Standardwert ${K_FR4} am Bauteil ${(u[0] - meas[0][1]).toFixed(1)} K wärmer – FR4 streut zwischen den Laminaten, dieses liegt am oberen Ende`)
}
console.log(failed ? `\n${failed} FEHLER` : '\nalles in Ordnung')
if (failed) process.exit(1)
