// EMV-Analyse gegen konstruierte Fälle prüfen:  npx tsx tests/emc.ts [datei.PcbDoc ...]
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import type { Board, Footprint, Pad, Vec2 } from '../src/core/model'
import { analyzeEmc, distanceTransform, estimateEmission } from '../src/core/emc/analyze'
import { importBoard } from '../src/core/importBoard'
import { importKicadPcb } from '../src/core/kicad/importPcb'
import { demoKicadPcb } from '../src/core/demo'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FAIL '} ${m}`); if (!c) failed++ }
const rect = (x0: number, y0: number, x1: number, y1: number): Vec2[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]
const pad = (num: string, x: number, y: number, net: number, layers = ['F.Cu']): Pad => ({ num, type: 'smd', shape: 'rect', at: { x, y }, local: { x, y }, rot: 0, size: { x: 1, y: 1 }, rratio: 0, layers, net })
const fp = (ref: string, value: string, pads: Pad[]): Footprint => ({ ref, value, lib: '', at: { x: 0, y: 0 }, rot: 0, side: 'top', pads, graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: false })
const mk = (p: Partial<Board>): Board => ({
  name: 't', source: 'boardlab', thickness: 1.6, copperLayers: ['F.Cu', 'B.Cu'], copperThickness: { 'F.Cu': 0.035, 'B.Cu': 0.035 },
  outline: [rect(0, 0, 60, 40)], bbox: { minX: 0, minY: 0, maxX: 60, maxY: 40 },
  graphics: [], texts: [], tracks: [], vias: [], zones: [], footprints: [], nets: ['', 'GND', 'SIG', '+3V3'], warnings: [], ...p
})

// Distanztransformation
{
  const m = new Uint8Array(100); m[0] = 1
  const d = distanceTransform(m, 10, 10)
  ok(Math.abs(d[99] - Math.hypot(9, 9)) < 1e-4 && d[0] === 0 && Math.abs(d[5] - 5) < 1e-6, 'Distanztransformation exakt')
}
const sig = { layer: 'F.Cu', a: { x: 5, y: 20 }, b: { x: 55, y: 20 }, w: 0.25, net: 2 }
// 1) durchgehende Massefläche unten
{
  const r = analyzeEmc(mk({ tracks: [sig], zones: [{ layer: 'B.Cu', net: 1, polys: [rect(0, 0, 60, 40)], filled: true }] }))
  const e = r.nets[0]
  console.log(`Volle Massefläche: ${e.length.toFixed(1)} mm, ohne Bezug ${e.unref.toFixed(1)} mm, Schleife ${e.loopArea.toFixed(1)} mm² (soll 50 × 1,6 = 80), ideal ${e.loopIdeal.toFixed(1)} mm²`)
  ok(Math.abs(e.loopArea - 80) < 2 && e.unref < 0.5 && e.gaps === 0, 'Bahn über voller Fläche: Schleife = Länge × Plattendicke, kein Befund')
  ok(r.stackVerdict.level === 'ok', 'Lagenaufbau als in Ordnung bewertet')
}
// 2) Schlitz in der Massefläche quer unter der Bahn
{
  const r = analyzeEmc(mk({ tracks: [sig], zones: [{ layer: 'B.Cu', net: 1, polys: [rect(0, 0, 60, 40)], holes: [[rect(25, 5, 35, 35)]], filled: true }] }))
  const e = r.nets[0]
  console.log(`Schlitz 10 × 30 mm: ohne Bezug ${e.unref.toFixed(1)} mm, Unterbrechungen ${e.gaps}, Schleife ${e.loopArea.toFixed(1)} mm², rot markierte Stücke: ${r.segments.filter(s => s.status !== 'ok').length}`)
  ok(e.gaps === 1 && e.unref > 7 && e.unref < 9 && e.loopArea > 90, 'Schlitz wird als eine Unterbrechung erkannt, Schleife wächst')
  const bad = r.segments.filter(s => s.status !== 'ok')
  ok(bad.length >= 1 && Math.min(...bad.map(s => s.a.x)) > 25.5 && Math.max(...bad.map(s => s.b.x)) < 34.5, 'markiertes Stück liegt im Schlitz')
}
// 3) gar keine Fläche
{
  const r = analyzeEmc(mk({ tracks: [sig, { layer: 'B.Cu', a: { x: 5, y: 35 }, b: { x: 55, y: 35 }, w: 0.5, net: 1 }] }))
  console.log(`Nur Masse-Leiterbahn 15 mm daneben: Schleife ${r.nets[0].loopArea.toFixed(0)} mm² (soll ≈ 50 × 15 = 750), Urteil: ${r.stackVerdict.title}`)
  ok(r.nets[0].loopArea > 700 && r.nets[0].loopArea < 800 && r.stackVerdict.level === 'error', 'ohne Fläche: Schleife bis zur Masse-Leiterbahn, Urteil „fehlt"')
}
// 4) Abblockkondensatoren
{
  const u = fp('U1', 'STM32F103', [pad('1', 30, 20, 3), pad('2', 31, 20, 1), pad('3', 32, 20, 2), pad('4', 33, 20, 2)])
  const near = fp('C1', '100nF', [pad('1', 30, 18, 3), pad('2', 31, 18, 1)])
  const far = fp('C2', '100nF', [pad('1', 30, 5, 3), pad('2', 31, 5, 1)])
  const elko = fp('C3', '470µF 16V', [pad('1', 30, 18.5, 3), pad('2', 31, 18.5, 1)])
  const z = [{ layer: 'B.Cu', net: 1, polys: [rect(0, 0, 60, 40)], filled: true }]
  const a = analyzeEmc(mk({ footprints: [u, near], zones: z })), b = analyzeEmc(mk({ footprints: [u, far], zones: z })), c = analyzeEmc(mk({ footprints: [u], zones: z })), d = analyzeEmc(mk({ footprints: [u, elko], zones: z })), e = analyzeEmc(mk({ footprints: [u, elko, far], zones: z }))
  ok(a.decaps[0].cap === 'C1' && Math.abs(a.decaps[0].distance - 2) < 0.01 && !a.findings.some(f => /Abblock/.test(f.title)), 'naher 100-nF-Kondensator: kein Befund')
  ok(b.findings.some(f => f.severity === 'warn' && /15,0 mm entfernt/.test(f.title)), 'ferner Kondensator: Warnung mit Abstand')
  ok(c.findings.some(f => f.severity === 'error' && /kein Abblockkondensator an \+3V3/.test(f.title)), 'fehlender Kondensator: Fehler')
  ok(d.findings.some(f => /nur ein großer Kondensator/.test(f.title)), 'nur Elko: Warnung')
  ok(e.decaps[0].cap === 'C2', 'Keramik hat Vorrang vor näherem Elko')
}
// 5) Netzspannung
{
  const j = fp('J1', '230V L/N', [pad('1', 10, 10, 4), pad('2', 10, 15, 5)])
  const b = mk({ nets: ['', 'GND', 'SIG', '+3V3', 'NetJ1_1', 'NetJ1_2'], footprints: [j], tracks: [{ layer: 'F.Cu', a: { x: 10, y: 10 }, b: { x: 30, y: 10 }, w: 1, net: 4 }, { layer: 'F.Cu', a: { x: 10, y: 5.5 }, b: { x: 30, y: 5.5 }, w: 1, net: 2 }] })
  const r = analyzeEmc(b)
  console.log(`Netzspannung: Netze ${r.mains?.nets.join(', ')}, Abstand ${r.mains?.minClearance.toFixed(2)} mm (konstruiert 3,5 mm Kante zu Kante), zu ${r.mains?.other}`)
  ok(!!r.mains && r.mains.nets.length === 2 && r.mains.minClearance > 3.1 && r.mains.minClearance <= 3.5 && r.findings.some(f => f.category === 'Sicherheit' && f.severity === 'warn'), 'Abstand Netzspannung ↔ Signal gemessen und bewertet')
}
// 6) Abstrahlung
{
  const e = estimateEmission(100, 10e6, 0.02, 2)!
  console.log(`Überschlag 100 mm², 10 MHz, 20 mA, 2 ns: ${e.worstLevel.toFixed(1)} dBµV/m bei ${(e.worstFreq / 1e6).toFixed(0)} MHz, Grenze ${e.limit}, Reserve ${e.margin.toFixed(1)} dB, zulässige Fläche ${e.maxArea.toFixed(0)} mm²`)
  ok(e.worstLevel > 20 && e.worstLevel < 60 && Math.abs(estimateEmission(200, 10e6, 0.02, 2)!.worstLevel - e.worstLevel - 6.02) < 0.05, 'doppelte Fläche → +6 dB')
  ok(Math.abs(estimateEmission(e.maxArea, 10e6, 0.02, 2)!.margin) < 0.05, 'zulässige Fläche trifft genau den Grenzwert')
}
// Demo + echte Dateien
const show = (name: string, b: Board) => {
  const r = analyzeEmc(b)
  console.log(`\n=== ${name}: ${r.ms} ms, Raster ${r.dx.toFixed(2)} mm, Rückleiter ${r.returnNets.join(', ') || '–'}`)
  console.log(`  Signallänge ${r.totalLength.toFixed(0)} mm, ohne Bezug ${r.unrefLength.toFixed(0)} mm (${(100 * r.unrefLength / Math.max(1, r.totalLength)).toFixed(0)} %), Unterbrechungen ${r.gaps}, Schleife ${r.loopArea.toFixed(0)} mm² (ideal ${r.loopIdeal.toFixed(0)})`)
  console.log('  Lagen: ' + r.layers.map(l => `${l.name} ${Math.round(l.coverage * 100)} % ${l.role}`).join(' · '))
  console.log(`  Urteil [${r.stackVerdict.level}]: ${r.stackVerdict.title} – ${r.stackVerdict.text}`)
  console.log('  Netze: ' + r.nets.slice(0, 6).map(e => `${e.name} ${e.loopArea.toFixed(0)} mm² (${e.unref.toFixed(0)}/${e.length.toFixed(0)} mm ohne Bezug, ${e.gaps}×)`).join(' · '))
  if (r.mains) console.log(`  Netzspannung: ${r.mains.nets.join(', ')} · Abstand ${r.mains.minClearance.toFixed(1)} mm zu ${r.mains.other} auf ${r.mains.layer}`)
  for (const f of r.findings) console.log(`   [${f.severity}] ${f.category}: ${f.title}`)
  return r
}
show('Demo', importKicadPcb(demoKicadPcb(), 'Demo'))
for (const file of process.argv.slice(2)) show(basename(file), importBoard(basename(file), new Uint8Array(readFileSync(file))))
console.log(failed ? `\n${failed} Test(s) fehlgeschlagen` : '\nAlle Tests bestanden')
process.exit(failed ? 1 : 0)
