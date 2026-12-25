// Bereich der Verlustleistungen in der Wärmerechnung: Nur der Anteil der Bauteile schwankt, nicht die Stromwärme. Dazu die Wege, auf
// denen Verlustdaten und Bereiche zur Rechnung kommen (Bauteil, Projekt, Gehäuse).
//   npx tsx tests/powerRange.ts
import type { Board, Footprint } from '../src/core/model'
import { classify } from '../src/core/packages'
import { importBoard } from '../src/core/importBoard'
import { demoKicadPcb } from '../src/core/demo'
import { simulateThermal, defaultThermalSettings, type HeatMap, type PartPower } from '../src/core/thermal/solver'
import { exact, thermalRun } from '../src/core/thermal/partPower'
import { autoPowers, userFromEffective } from '../src/core/thermal/autoPower'
import { simulateCoupled } from '../src/core/current/coupled'
import { defaultCurrentSettings } from '../src/core/current/solver'
import { loadProject, saveProject } from '../src/core/edit/project'
import { caseHeat, type HeatPart } from '../src/core/case/heat'
import { computeCase } from '../src/core/case/studio'
import { wallBody } from '../src/core/case/fit'
import { defaultCase } from '../src/core/case/types'
import { thermalCompare } from '../src/mcp/checks3'

let failed = 0
const ok = (c: boolean, m: string) => { console.log((c ? '  ok   ' : '  FEHLER ') + m); if (!c) failed++ }
const f1 = (v?: number) => v === undefined ? '?' : v.toFixed(1)

const NETS = ['', 'GND', '+12V', '+5V', '+24V', 'SW', 'BST', 'FB', 'COMP', 'VIN']
const soic = (ref: string, value: string, x: number, y: number, nets: number[]): Footprint => ({
  ref, value, lib: 'Package_SO:SOIC-8_3.9x4.9mm_P1.27mm', at: { x, y }, rot: 0, side: 'top',
  pads: nets.map((net, i) => { const l = { x: i < 4 ? -2.5 : 2.5, y: ((i < 4 ? i : 7 - i) - 1.5) * 1.27 }; return { num: String(i + 1), type: 'smd', shape: 'rect', at: { x: x + l.x, y: y + l.y }, local: l, size: { x: 1.9, y: 0.6 }, rot: 0, layers: ['F.Cu'], net } }),
  graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: false
}) as unknown as Footprint
const two = (ref: string, value: string, lib: string, x: number, y: number, a: number, b: number): Footprint =>
  ({ ...soic(ref, value, x, y, []), lib, pads: [[-2, a], [2, b]].map(([dx, net], i) => ({ num: String(i + 1), type: 'smd', shape: 'rect', at: { x: x + dx, y }, local: { x: dx, y: 0 }, size: { x: 1.8, y: 2 }, rot: 0, layers: ['F.Cu'], net })) }) as unknown as Footprint
const make = (footprints: Footprint[]): Board => ({
  name: 't', source: 'boardlab', thickness: 1.6, copperLayers: ['F.Cu', 'B.Cu'], copperThickness: { 'F.Cu': 0.035, 'B.Cu': 0.035 }, nets: NETS,
  outline: [[{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 40 }, { x: 0, y: 40 }]], bbox: { minX: 0, minY: 0, maxX: 60, maxY: 40 },
  footprints, tracks: [{ a: { x: 3, y: 6 }, b: { x: 57, y: 6 }, w: 1, layer: 'F.Cu', net: 2 }], vias: [], zones: [], graphics: [], texts: [], warnings: []
}) as unknown as Board
const S = { ...defaultThermalSettings, maxCells: 5000, frames: 1, duration: 1, gridCheck: false }
/** 2 W Stromwärme auf der Leiterbahn */
const joule = (w: number): HeatMap[] => [{ ox: 3, oy: 5.5, dx: 1, nx: 54, ny: 1, data: new Float32Array(54).fill(w / 54), layer: 'F.Cu' }]
const board = make([soic('U1', 'X', 15, 8, [1, 1, 1, 1, 1, 1, 1, 1]), soic('U2', 'X', 45, 30, [1, 1, 1, 1, 1, 1, 1, 1])])
const at = (pp: PartPower[], k: 'pLo' | 'pHi') => exact(pp.map(p => ({ ...p, power: p[k] ?? p.power })))

console.log('Bereich gegen die Rechnung mit den Grenzleistungen')
{
  // U1 sitzt neben der heißen Bahn und trägt selbst fast nichts bei: 5 … 40 mW statt 10 mW dürfen die 2 W der Bahn nicht mitskalieren
  const pp: PartPower[] = [{ ref: 'U1', power: 0.01, pLo: 0.005, pHi: 0.04 }], m = joule(2)
  const r = simulateThermal(board, pp, S, undefined, m), pure = simulateThermal(board, exact(pp), S, undefined, m), top = simulateThermal(board, at(pp, 'pHi'), S, undefined, m)
  const more = r.basis!.hi! - pure.basis!.hi!, real = top.steadyMax - pure.steadyMax
  ok(more >= 0 && more < 1, `Strom heizt die Bahn auf ${f1(r.steadyMax)} °C: obere Grenze ${f1(r.basis!.hi)} statt ${f1(pure.basis!.hi)} °C ohne Bereich (mit 40 mW gerechnet + ${real.toFixed(2)} K)`)
  const a = r.parts[0], b = top.parts[0], c = pure.parts[0]
  ok(a.basis!.hi! >= b.steadyJunction && a.basis!.hi! - c.basis!.hi! < b.steadyJunction - a.steadyJunction + 0.1, `U1 ${f1(a.steadyJunction)} °C bis ${f1(a.basis!.hi)} °C, mit 40 mW ${f1(b.steadyJunction)} °C`)
}
{
  // U1 genau 0,4 W, U2 0,1 … 1 W: Im Mittel ist U1 am heißesten, an der oberen Grenze U2
  const pp: PartPower[] = [{ ref: 'U1', power: 0.4 }, { ref: 'U2', power: 0.1, pLo: 0.05, pHi: 1 }]
  const r = simulateThermal(board, pp, S), top = simulateThermal(board, at(pp, 'pHi'), S), low = simulateThermal(board, at(pp, 'pLo'), S)
  ok(r.basis!.hi! >= top.steadyMax && r.basis!.lo! <= low.steadyMax, `anderes Bauteil wird das heißeste: Bereich ${f1(r.basis!.lo)} … ${f1(r.basis!.hi)} °C enthält ${f1(low.steadyMax)} und ${f1(top.steadyMax)} °C`)
  ok(r.parts.every(p => p.basis!.hi! >= top.parts.find(q => q.ref === p.ref)!.steadyJunction && p.basis!.lo! <= low.parts.find(q => q.ref === p.ref)!.steadyJunction), 'jedes Bauteil liegt an beiden Grenzen im eigenen Bereich')
  ok(thermalRun(board, pp, S).basis!.hi === r.basis!.hi, 'thermalRun ist dieselbe Rechnung')
  const none = simulateThermal(board, [{ ref: 'U1', power: 0.4 }, { ref: 'U2', power: 0.1, pLo: 0, pHi: 0.1 }], S)
  ok(Number.isFinite(none.parts[1].basis!.lo!) && none.parts[1].basis!.lo! >= 25, 'untere Grenze 0 W: Bereich bleibt lesbar')
}
{
  const cur = { ...defaultCurrentSettings, maxCells: 8000, gridCheck: false }, b = make([{ ...soic('J1', 'X', 5, 6, [2]), pads: [{ ...soic('J1', 'X', 5.5, 6 + 1.905, [2]).pads[0] }] } as Footprint, { ...soic('J2', 'X', 57, 6, [2]), pads: [{ ...soic('J2', 'X', 57.5, 6 + 1.905, [2]).pads[0] }] } as Footprint, soic('U1', 'X', 15, 20, [1, 1, 1, 1, 1, 1, 1, 1])])
  const terms = { '+12V': [{ ref: 'J1', pad: '1', role: 'source' as const, current: 0, volts: 12 }, { ref: 'J2', pad: '1', role: 'load' as const, current: 3 }] }, pp: PartPower[] = [{ ref: 'U1', power: 0.3, pLo: 0.15, pHi: 0.9 }]
  const c = simulateCoupled(b, terms, ['+12V'], pp, cur, S), p = simulateCoupled(b, terms, ['+12V'], exact(pp), cur, S), t = simulateCoupled(b, terms, ['+12V'], at(pp, 'pHi'), cur, S)
  ok(c.converged && c.results.length === 1 && Math.abs(c.thermal.steadyMax - p.thermal.steadyMax) < 0.5, `mit Strom gekoppelt: ${c.rounds} Runden, ${f1(c.thermal.steadyMax)} °C wie ohne Bereich`)
  ok(c.thermal.basis!.hi! >= t.thermal.steadyMax && c.basis.hi! > p.basis.hi!, `Bereich im Endzustand bis ${f1(c.thermal.basis!.hi)} °C enthält 0,9 W (${f1(t.thermal.steadyMax)} °C)`)
}
{
  // kein Netz lässt sich rechnen: Die Wärme der Bauteile bleibt, mit ihrem Bereich
  const pp: PartPower[] = [{ ref: 'U1', power: 0.3, pLo: 0.15, pHi: 0.9 }], c = simulateCoupled(board, {}, [], pp, defaultCurrentSettings, S), t = simulateThermal(board, at(pp, 'pHi'), S)
  ok(!c.results.length && c.thermal.basis!.hi! >= t.steadyMax, `ohne Strom: Bereich bis ${f1(c.thermal.basis!.hi)} °C enthält 0,9 W (${f1(t.steadyMax)} °C)`)
}

console.log('Verlustdaten und Regler')
{
  // Abwärtswandler MP1584 (Datenblatt: SW EN COMP FB GND FREQ IN BST), nur Padnummern: Eingang +12V, EN an +24V. Früher galt die höchste Spannung als Eingang
  const b = make([soic('U1', 'MP1584', 15, 20, [5, 4, 8, 7, 1, 0, 2, 6]), two('L1', '10uH', 'Inductor_SMD:L_1210', 25, 20, 5, 3), two('D1', 'STPS2L40', 'Diode_SMD:D_SMB', 25, 30, 5, 1), two('R9', '1k', 'Resistor_SMD:R_1206', 35, 30, 2, 4)])
  const pk = new Map(b.footprints.map(f => [f.ref, classify(f)])), currents = new Map([[3, { current: 1 }]]), run = (x: Board) => autoPowers({ board: x, pkgs: pk, currents })
  const d = run(b).find(a => a.ref === 'D1')
  // Leitanteil 1 − (5 + 0,5)/(12 + 0,5) = 0,56; mit 24 V wären es 0,776. Schottky ohne Datenbankeintrag 0,5 V (geschätzt)
  ok(d?.w !== undefined && Math.abs(d.w - 0.5 * 0.56) < 0.01, `Diode am Wandler mit der Spannung am Eingangspin: ${d?.w?.toFixed(3)} W, von Hand 0,280 W – ${d?.note}`)
  const e = { ...b, footprints: b.footprints.map(f => f.ref === 'L1' ? { ...f, loss: { dcr: 50 } } : f) }, l = run(e).find(a => a.ref === 'L1')
  ok(l?.w !== undefined && Math.abs(l.w - 0.05) < 1e-6 && run(b).find(a => a.ref === 'L1')?.w === undefined, `DCR 50 mΩ am Bauteil gespeichert: 1 A² · 50 mΩ = 50 mW, ohne eigene Übergabe (${l?.w})`)
  const o = autoPowers({ board: e, pkgs: pk, currents, loss: { L1: { dcr: 100 } } }).find(a => a.ref === 'L1')
  ok(o?.w !== undefined && Math.abs(o.w - 0.1) < 1e-6, 'eine Übergabe geht vor')
  const bad = { ...b, footprints: b.footprints.map(f => f.ref === 'L1' ? { ...f, loss: { dcr: 50, fsw: 'x', duty: 7, fremd: 1 } } : f.ref === 'D1' ? { ...f, loss: { dcr: -1 } } : f) } as unknown as Board
  const back = loadProject(saveProject(bad)), loss = (r: string) => JSON.stringify((back as Board).footprints.find(f => f.ref === r)!.loss)
  ok(loss('L1') === '{"dcr":50}' && loss('D1') === undefined, `Projekt laden: nur lesbare Verlustdaten bleiben (${loss('L1')})`)
  ok(userFromEffective({ U7: 0 }, [], {}).U7 === 0, '0 W für ein Bauteil ohne bekannte Leistung bleibt als Antwort stehen')
}

console.log('Gehäuse')
{
  const b = importBoard('demo.kicad_pcb', new TextEncoder().encode(demoKicadPcb())) as Board, s = defaultCase(), g = await computeCase(b, s, { powers: { U3: 0.4 } }), geo = { ...g, ...wallBody(g.faces) }
  const pp: HeatPart[] = [{ ref: 'Q1', power: 0.5 }, { ref: 'U3', power: 0.4, pLo: 0.2, pHi: 1 }], of = (l: HeatPart[]) => caseHeat(b, s, geo, l)
  const r = of(pp), n = of(pp.map(({ pLo: _l, pHi: _h, ...p }) => p)), t = of([{ ref: 'Q1', power: 0.5 }, { ref: 'U3', power: 1 }]), x = (h: typeof r, ref: string) => h.parts.find(p => p.ref === ref)!
  ok(r.air === n.air && r.basis.hi! >= t.air && r.basis.hi! > n.basis.hi!, `Innenluft ${f1(r.air)} °C, Bereich bis ${f1(r.basis.hi)} °C (ohne Leistungsbereich ${f1(n.basis.hi)}), mit 1 W ${f1(t.air)} °C`)
  ok(['Q1', 'U3'].every(q => x(r, q).basis!.hi! >= x(t, q).t) && r.plastic!.basis.hi! >= t.plastic!.t, `U3 bis ${f1(x(r, 'U3').basis!.hi)} °C, mit 1 W ${f1(x(t, 'U3').t)} °C; Kunststoff bis ${f1(r.plastic!.basis.hi)} °C`)
  const v = of([{ ref: 'U3', power: 0.4, rb: 60, uRb: 0.5 }]), w = of([{ ref: 'U3', power: 0.4, rb: 60, uRb: 0.1 }])
  ok(x(v, 'U3').basis!.hi! > x(w, 'U3').basis!.hi! + 1, 'Unsicherheit des Wärmewiderstands kommt im Gehäuse an')
  const q = 'Verlustleistung U3', asks = (h: typeof r) => h.basis.inputs!.some(i => i.name === q && i.trust === 'fehlt')
  ok(asks(of([{ ref: 'Q1', power: 0.5 }])) && !asks(of([{ ref: 'Q1', power: 0.5 }, { ref: 'U3', power: 0 }])), 'mit 0 W beantwortet: keine Frage mehr nach U3')
}

console.log('Vergleich mit Messungen')
{
  const go = (method?: 'camera' | 'contact') => (thermalCompare(board, { points: [{ x: 15, y: 20, temp_c: 40, ambient_c: 25, surface: 'copper', ...(method ? { method } : {}) }], powers: { U1: 0.4 } }).out as { rms_k: number | null }).rms_k
  ok(go() === null && go('contact') !== null, 'blankes Kupfer: Kamerawert zählt nicht, Thermoelement (method contact) schon')
}
console.log(failed ? `\n${failed} Fehler` : '\nalle Prüfungen bestanden')
process.exit(failed ? 1 : 0)
