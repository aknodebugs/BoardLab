// EMV-Analyse gegen konstruierte Fälle prüfen:  npx tsx tests/emc.ts [datei.PcbDoc ...]
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import type { Board, Footprint, Pad, Vec2 } from '../src/core/model'
import { analyzeEmc, distanceTransform, estimateEmission } from '../src/core/emc/analyze'
import { setStackup } from '../src/core/stackup'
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
  ok(a.decaps[0].cap === 'C1' && Math.abs(a.decaps[0].distance - 2) < 0.01 && !a.findings.some(f => /Abblock/.test(f.title) && f.severity !== 'info') && a.decaps[0].level === 'offen', 'naher 100-nF-Kondensator, noch nicht verlegt: keine Warnung, aber auch nicht „in Ordnung"')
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
  // Von Hand: kleine Schleife im Freiraum, E = 120·π²·I·A/(λ²·r), Boden verdoppelt. 600 MHz: nur die Grundwelle liegt unter 1 GHz,
  // Rechteck mit halber Einschaltdauer → Spitze 2·I/π, Effektivwert geteilt durch √2.
  const lam = 299792458 / 600e6, E = 2 * 120 * Math.PI ** 2 * (0.02 * 2 / Math.PI / Math.SQRT2) * 100e-6 / (lam * lam * 3), soll = 20 * Math.log10(E / 1e-6), ist = estimateEmission(100, 600e6, 0.02, 0.1)!
  console.log(`Grundwelle 600 MHz: ${ist.worstLevel.toFixed(3)} dBµV/m, von Hand ${soll.toFixed(3)}`)
  ok(ist.worstFreq === 600e6 && Math.abs(ist.worstLevel - soll) < 0.02, 'Feldstärke stimmt mit der Formel der kleinen Schleife überein')
  ok(ist.valid === false === (ist.worstFreq > ist.validTo) && estimateEmission(100, 10e6, 0.02, 2, 0.5, 200)!.validTo < 200e6, 'Gültigkeitsgrenze: Umfang unter λ/4')
  ok(estimateEmission(100, 1000, 1, 5) !== undefined, 'auch bei 1 kHz werden die Oberwellen ab 30 MHz geprüft')
  const e = estimateEmission(100, 10e6, 0.02, 2)!
  console.log(`Überschlag 100 mm², 10 MHz, 20 mA, 2 ns: ${e.worstLevel.toFixed(1)} dBµV/m bei ${(e.worstFreq / 1e6).toFixed(0)} MHz, Grenze ${e.limit}, Reserve ${e.margin.toFixed(1)} dB, zulässige Fläche ${e.maxArea.toFixed(0)} mm²`)
  ok(e.worstLevel > 20 && e.worstLevel < 60 && Math.abs(estimateEmission(200, 10e6, 0.02, 2)!.worstLevel - e.worstLevel - 6.02) < 0.05, 'doppelte Fläche → +6 dB')
  ok(Math.abs(estimateEmission(e.maxArea, 10e6, 0.02, 2)!.margin) < 0.05, 'zulässige Fläche trifft genau den Grenzwert')
}
const gnd = (layer: string, holes?: Vec2[][]) => ({ layer, net: 1, polys: [rect(0, 0, 60, 40)], ...(holes ? { holes: [holes] } : {}), filled: true })
const tr = (layer: string, net: number, ...p: [number, number][]) => p.slice(1).map((q, i) => ({ layer, net, w: 0.25, a: { x: p[i][0], y: p[i][1] }, b: { x: q[0], y: q[1] } }))
const bad = (r: ReturnType<typeof analyzeEmc>) => r.findings.filter(f => f.severity === 'warn' || f.severity === 'error')
// 7) Netznamen, die nach Netzspannung aussehen, aber keine sind
{
  const names = ['L1', 'L2', 'L_SW', 'N_SLEEP', 'PE_EN', 'L_LED', 'LINE_IN', 'PHASE_A', 'PE', 'N']
  const wrong = names.filter(n => { const r = analyzeEmc(mk({ nets: ['', 'GND', n, '+5V'], tracks: [sig], zones: [gnd('B.Cu')], footprints: [fp('C9', '10nF 240V', [pad('1', 5, 20, 2), pad('2', 6, 20, 1)]), fp('L9', '10uH', [pad('1', 5, 22, 3), pad('2', 6, 22, 2)])] })); return r.mains || r.findings.some(f => f.category === 'Sicherheit') })
  ok(!wrong.length, `Kleinspannungsnetze ${names.join(', ')} gelten nicht als Netzspannung${wrong.length ? ': falsch bei ' + wrong.join(', ') : ''}`)
}
// 8) Lagenabstand aus dem wirklichen Aufbau, Bögen zählen mit
{
  const L4 = ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu'], cu = { 'F.Cu': 0.035, 'In1.Cu': 0.0152, 'In2.Cu': 0.0152, 'B.Cu': 0.035 }
  const b = mk({ copperLayers: L4, copperThickness: cu, tracks: [sig], zones: [gnd('In1.Cu')] })
  for (const [id, h] of [['JLC04161H-7628', 0.2104], ['JLC04161H-3313', 0.0994]] as const) {
    const e = analyzeEmc(setStackup(b, id).board).nets[0], soll = 50 * (h + 0.035 / 2 + 0.0152 / 2)
    console.log(`${id}: Schleife ${e.loopArea.toFixed(3)} mm², von Hand ${soll.toFixed(3)}`)
    ok(Math.abs(e.loopArea - soll) < 0.02 * soll, `Schleifenfläche mit dem Prepreg von ${id}`)
    ok(e.loopIdeal <= e.loopArea + 1e-9, 'der Vergleichswert ist nie größer als die wirkliche Schleife')
  }
  const r = analyzeEmc(mk({ tracks: [{ layer: 'F.Cu', a: { x: 20, y: 20 }, b: { x: 30, y: 30 }, m: { x: 30 - 10 * Math.SQRT1_2, y: 20 + 10 * Math.SQRT1_2 }, w: 0.25, net: 2 }], zones: [gnd('B.Cu')] })), viertel = 10 * Math.PI / 2
  const bogen = analyzeEmc(mk({ tracks: [{ layer: 'F.Cu', a: { x: 20, y: 20 }, b: { x: 30, y: 10 }, m: { x: 20 + 10 * (1 - Math.SQRT1_2), y: 20 - 10 * Math.SQRT1_2 }, w: 0.25, net: 2 }], zones: [gnd('B.Cu')] }))
  ok(Math.abs(bogen.layers[0].trackLength - viertel) < 1e-3 && Math.abs(bogen.nets[0].length - viertel) < 0.01 && r.nets[0].length > 14.2, `Viertelkreis zählt mit ${bogen.nets[0].length.toFixed(3)} mm (von Hand ${viertel.toFixed(3)})`)
}
// 9) Weg im Kupfer statt Luftlinie
{
  const u = (v = 'STM32F103') => fp('U1', v, [pad('1', 10, 30, 3), pad('2', 13, 34, 1), pad('3', 16, 30, 2), pad('4', 16, 34, 2)])
  const c1 = fp('C1', '100nF', [pad('1', 12, 30, 3), pad('2', 13, 30, 1)]), c2 = fp('C2', '100nF', [pad('1', 5, 30, 3), pad('2', 5, 32, 1)])
  const umweg = tr('F.Cu', 3, [10, 30], [10, 20], [12, 20], [12, 30]), back = tr('F.Cu', 1, [13, 30], [13, 34])
  const r = analyzeEmc(mk({ footprints: [u(), c1], tracks: [...umweg, ...back] })), d = r.decaps[0]
  console.log(`Umweg: ${d.distance.toFixed(2)} mm (von Hand 10 + 2 + 10 = 22), Luftlinie ${d.air?.toFixed(2)}, Masse zurück ${d.back?.toFixed(2)} (von Hand 4)`)
  ok(!!d.routed && d.distance <= 22.01 && d.distance > 21 && Math.abs(d.back! - 4) < 0.05 && d.level === 'warn', 'Kondensator 2 mm daneben, aber 22 mm Zuleitung: Warnung')
  const s = analyzeEmc(mk({ footprints: [u(), c1, c2], tracks: [...umweg, ...back, ...tr('F.Cu', 3, [10, 30], [5, 30])] })).decaps[0]
  ok(s.cap === 'C2' && Math.abs(s.distance - 5) < 0.02 && s.level === 'ok', 'der Kondensator mit dem kürzesten Kupferweg zählt, nicht der mit der kürzesten Luftlinie')
  const dnp = analyzeEmc(mk({ footprints: [u(), { ...c1, dnp: true }], tracks: umweg }))
  ok(dnp.findings.some(f => f.severity === 'error' && /kein Abblock/.test(f.title)), 'nicht bestückter Kondensator zählt nicht')
  const lib = (v: string, l: string) => analyzeEmc(mk({ footprints: [u(), { ...fp('C1', v, [pad('1', 12, 30, 3), pad('2', 13, 30, 1)]), lib: l, props: { Description: 'Unpolarized capacitor, electronics' } }], tracks: [...tr('F.Cu', 3, [10, 30], [12, 30]), ...back] }))
  ok(!bad(lib('10uF', 'Capacitor_SMD:C_0603_1608Metric')).some(f => /Kondensator/.test(f.title)) && bad(lib('10uF', 'Capacitor_SMD:CP_Elec_4x5.4')).some(f => /großer/.test(f.title)), '10 µF Keramik 0603 wirkt am Pin, ein Elko gleicher Größe nicht')
  const zwei = (v: string) => analyzeEmc(mk({ footprints: [fp('U1', v, [pad('1', 10, 30, 3), pad('2', 13, 34, 1), pad('3', 20, 30, 3), pad('4', 16, 34, 2)]), c1], tracks: [...tr('F.Cu', 3, [10, 30], [12, 30]), ...tr('F.Cu', 3, [10, 30], [10, 28], [20, 28], [20, 30]), ...back] })).findings.filter(f => f.refs?.[0] === 'U1' && /3V3/.test(f.title + f.detail) && f.severity !== 'ok')
  ok(zwei('XYZ123')[0]?.severity === 'info' && zwei('STM32F103')[0]?.severity === 'warn', 'zweiter Pin am Netz, Name unbekannt: Hinweis; beim Controller Warnung')
  const x = analyzeEmc(mk({ footprints: [u('XYZ123')], nets: ['', 'GND', 'SIG', 'EN1V8'] }))
  ok(!x.decaps.length && x.decapSkipped?.[0]?.ref === 'U1' && x.findings.some(f => f.severity === 'info' && /nicht geprüft/.test(f.title)), 'EN1V8 ist keine Versorgung; der Baustein steht unter „nicht geprüft"')
  const akku = analyzeEmc(mk({ nets: ['', 'GND', 'BAT-', 'AVDD'], footprints: [u('BQ77905'), fp('C1', '1uF', [pad('1', 12, 30, 3), pad('2', 16, 32, 2)])], tracks: [...tr('F.Cu', 3, [10, 30], [12, 30])], zones: [gnd('B.Cu')] }))
  ok(akku.decaps[0]?.cap === 'C1' && akku.decaps[0].level === 'ok', 'Kondensator nach Akku-Minus zählt als Masse des Bausteins')
}
// 10) Sacklöcher und verdeckte Vias
{
  const L4 = ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu'], cu = Object.fromEntries(L4.map(l => [l, 0.035]))
  const u = fp('U1', 'STM32F103', [pad('1', 10, 30, 3), pad('2', 13, 34, 1), pad('3', 16, 30, 2), pad('4', 16, 34, 2)]), c = fp('C1', '100nF', [pad('1', 14, 30, 3), pad('2', 14, 32, 1)])
  const v = (x: number, net: number, span?: [string, string]) => ({ at: { x, y: 30 }, d: 0.45, drill: 0.2, net, ...(span ? { span } : {}) })
  const at = (span: [string, string]) => analyzeEmc(mk({ copperLayers: L4, copperThickness: cu, footprints: [u, c], vias: [v(11, 3, span), v(13, 3, span)], tracks: [...tr('F.Cu', 3, [10, 30], [11, 30]), ...tr('F.Cu', 3, [13, 30], [14, 30]), ...tr('In2.Cu', 3, [11, 30], [13, 30])] })).decaps[0]
  const tief = at(['F.Cu', 'In2.Cu']), flach = at(['F.Cu', 'In1.Cu'])
  ok(!!tief.routed && tief.vias === 2 && tief.distance > 4 && !flach.routed && flach.level === 'warn', `Sackloch bis zur Lage der Bahn verbindet (${tief.distance.toFixed(2)} mm), eines darüber nicht`)
  const n = (span: [string, string] | undefined, ...t: Board['tracks']) => analyzeEmc(mk({ copperLayers: L4, copperThickness: cu, vias: [v(20, 2, span)], tracks: t })).nets[0].layerChanges
  ok(n(['In1.Cu', 'In2.Cu'], ...tr('In1.Cu', 2, [10, 30], [20, 30]), ...tr('In2.Cu', 2, [20, 30], [30, 30])) === 1 && n(['F.Cu', 'In1.Cu'], ...tr('F.Cu', 2, [10, 30], [20, 30]), ...tr('B.Cu', 2, [20, 30], [30, 30])) === 0 && n(undefined, ...tr('F.Cu', 2, [10, 30], [20, 30])) === 0, 'Lagenwechsel nur, wo die Hülse Kupfer des Netzes auf zwei Lagen trifft')
}
// 11) Bezugsfläche: schmale Schlitze, Masse neben der Bahn, zusammenhängende Lücken
{
  const cross = (y0: number, y1: number, x1 = 30.5) => analyzeEmc(mk({ tracks: [sig], zones: [gnd('B.Cu', [rect(29.5, y0, x1, y1)])] }))
  const lang = cross(5, 35), kurz = cross(18, 22), eng = cross(5, 35, 29.8)
  ok(lang.slots?.length === 1 && lang.gaps === 0 && Math.abs(lang.slots[0].at.x - 30) < 0.2 && Math.abs(lang.slots[0].width - 1) < 0.2 && lang.findings.some(f => /Schlitz/.test(f.title)) && eng.slots?.length === 1, 'Schlitz 1 × 30 mm und 0,3 × 30 mm unter der Bahn gemeldet')
  ok(!kurz.slots?.length, 'Schlitz 1 × 4 mm: Umweg etwa 5 mm, kein Befund')
  // Der Rückstrom fließt auf der nächsten Fläche. Eine zweite dahinter nimmt ihn nur auf, wo Vias beide verbinden – ohne sie bleibt der Schlitz ein Schlitz
  const zwei = (...x: number[]) => analyzeEmc(mk({ copperLayers: ['F.Cu', 'In1.Cu', 'B.Cu'], copperThickness: { 'F.Cu': 0.035, 'In1.Cu': 0.035, 'B.Cu': 0.035 }, tracks: [sig], vias: x.map(x => ({ at: { x, y: 21 }, d: 0.6, drill: 0.3, net: 1 })), zones: [gnd('In1.Cu', [rect(29.5, 5, 30.5, 35)]), gnd('B.Cu')] })).slots?.length
  ok(zwei() === 1 && zwei(28) === 1 && zwei(10, 50) === 1, 'zweite Masselage darunter ohne Masse-Vias beidseits der Kreuzung: Schlitz bleibt gemeldet')
  ok(!zwei(28, 32), 'mit Masse-Vias auf beiden Seiten: kein Befund')
  const neben = analyzeEmc(mk({ tracks: [{ ...sig, layer: 'B.Cu' }], zones: [gnd('B.Cu', [rect(4.5, 19.6, 55.5, 20.4)])] }))
  ok(neben.unrefLength === 0 && neben.nets[0].loopArea < 50 * 0.6, `Bahn in der Massefläche, Masse 0,28 mm daneben: Bezug vorhanden, Schleife ${neben.nets[0].loopArea.toFixed(0)} mm²`)
  const frei = [rect(10, 5, 14, 35), rect(40, 5, 44, 35)]
  const getrennt = analyzeEmc(mk({ tracks: [...tr('F.Cu', 2, [5, 10], [12, 10]), ...tr('F.Cu', 2, [42, 30], [55, 30])], zones: [gnd('B.Cu', frei)] })), knick = analyzeEmc(mk({ tracks: [...tr('F.Cu', 2, [5, 10], [12, 10], [12, 12], [20, 12])], zones: [gnd('B.Cu', [rect(9.3, 5, 14.7, 35)])] }))
  ok(getrennt.gaps === 0 && knick.gaps === 1 && !!knick.gapList?.[0] && Math.abs(knick.gapList[0].length - 5.4) < 0.3, `zwei Lücken von je 1 mm an getrennten Bahnen zählen nicht zusammen, eine über drei Stücke einmal (${knick.gapList?.[0]?.length.toFixed(1)} mm, von Hand 5,4)`)
}
// 12) Lagenaufbau: gemessen statt nach der Rolle
{
  const L4 = ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu'], cu = Object.fromEntries(L4.map(l => [l, 0.035])), viel = Array.from({ length: 6 }, (_, i) => tr('F.Cu', 2, [5, 5 + 5 * i], [55, 5 + 5 * i])[0])
  const innen = tr('In1.Cu', 2, [5, 38], [55, 38])
  const gut = analyzeEmc(mk({ copperLayers: L4, copperThickness: cu, tracks: [...viel, ...innen], zones: [gnd('In1.Cu', [rect(4, 37.5, 56, 38.5)]), gnd('In2.Cu')] }))
  const schlecht = analyzeEmc(mk({ copperLayers: L4, copperThickness: cu, tracks: viel, zones: [gnd('B.Cu')] }))
  ok(gut.stackVerdict.level === 'ok' && gut.layers[0].refShare! > 0.99, 'Masselage mit einzelnen Bahnen gilt als Bezug')
  ok(schlecht.stackVerdict.level === 'warn' && schlecht.layers[0].refShare === 0 && /F\.Cu 0 %/.test(schlecht.stackVerdict.text), 'Masse erst auf der vierten Lage: Warnung mit gemessenem Anteil')
  const nfc = analyzeEmc(mk({ nets: ['', 'GND', 'SIG', 'NFC_ANT1'], tracks: [...tr('F.Cu', 2, [5, 5], [55, 5]), ...tr('F.Cu', 3, [5, 25], [55, 25], [55, 35], [5, 35])], zones: [{ layer: 'B.Cu', net: 1, polys: [rect(0, 0, 60, 15)], filled: true }] }))
  ok(nfc.unrefLength === 0 && nfc.gapList?.length === 0 && nfc.layers[0].refShare === 1 && nfc.nets.length === 1 && nfc.findings.some(f => /Antenne nicht bewertet: NFC_ANT1/.test(f.title)), 'Antennenspule zählt nicht als Bahn ohne Bezugsfläche und wird genannt')
  const leer = analyzeEmc(mk({}))
  ok(leer.stackVerdict.level !== 'ok' && !leer.findings.some(f => f.severity === 'ok') && leer.findings.some(f => /nicht geprüft/.test(f.title)), 'leere Platine: nirgends „in Ordnung"')
  const l1 = analyzeEmc(mk({ copperLayers: ['F.Cu'], copperThickness: { 'F.Cu': 0.035 }, tracks: [sig], zones: [gnd('F.Cu', [rect(4.5, 19.6, 55.5, 20.4)])] }))
  ok(/Eine Lage/.test(l1.stackVerdict.title), 'eine Lage wird nicht „Zwei Lagen" genannt')
  ok(!!gut.basis?.method && gut.basis.limits!.length > 3 && gut.basis.inputs!.some(i => i.name === 'Lagenaufbau'), 'Verfahren, Annahmen und Grenzen stehen am Ergebnis')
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
