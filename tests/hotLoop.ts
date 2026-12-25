// Schleifenprüfung der Schaltregler (core/emc/hotLoop.ts):  npx tsx tests/hotLoop.ts
//   (a) Abwärtswandler mit Diode, alles auf F.Cu: Schleife = Rechteck 4 × 8 mm → 32 mm², Länge 24 mm, Hinweis C_in
//   (b) derselbe mit Rückweg über B.Cu (zwei Vias): Lagenwechsel gezählt, Hinweis mit Via-Zahl nach AN-1149 (Strom bekannt)
//   (c) Aufwärtswandler mit Diode: Fünfeck 28 mm²
//   (d) ohne Spule: „nicht bestimmbar" mit Grund; Einbindung in die EMV-Analyse und das MCP-Werkzeug
//   (e) Fläche sich kreuzender und räumlicher Schleifen gegen exakte Werte
//   (f) Weg durch das Kupfer: Schlitz, Bogen mit Abzweig, Lagenwechsel – gegen exakte Längen
//   (g) Bauteile: doppelte Pad-Nummern, Diode mit drei Pads, Stecker, Schutzdioden, externe Transistoren, parallele Vias, importierte Füllung
//   Optional: BOARDLAB_EASYEDA_DIR=<Ordner> prüft alle Projekte darin (ohne feste Erwartung, nur dass es durchläuft)
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Board, Footprint, Pad, Track } from '../src/core/model'
import { analyzeHotLoops, hotLoopMarkdown } from '../src/core/emc/hotLoop'
import { copperPath, enclosedArea, loopSurface } from '../src/core/emc/copperPath'
import { analyzeEmc } from '../src/core/emc/analyze'
import { importBoard } from '../src/core/importBoard'
import { hotLoop } from '../src/mcp/checks3'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FAIL '} ${m}`); if (!c) failed++ }
const near = (a: number, b: number, tol = 1e-6) => Math.abs(a - b) <= tol

const smd = (num: string, x: number, y: number, net: number, layer = 'F.Cu'): Pad => ({ num, type: 'smd', shape: 'rect', at: { x, y }, local: { x: 0, y: 0 }, rot: 0, size: { x: 0.8, y: 0.8 }, rratio: 0, layers: [layer, layer[0] + '.Mask'], net })
const fp = (ref: string, value: string, lib: string, pads: Pad[]): Footprint => {
  const at = { x: pads.reduce((s, p) => s + p.at.x, 0) / pads.length, y: pads.reduce((s, p) => s + p.at.y, 0) / pads.length }
  for (const p of pads) p.local = { x: p.at.x - at.x, y: p.at.y - at.y }
  return { ref, value, lib, at, rot: 0, side: 'top', pads, graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: false }
}
const tr = (ax: number, ay: number, bx: number, by: number, net: number, layer = 'F.Cu'): Track => ({ layer, a: { x: ax, y: ay }, b: { x: bx, y: by }, w: 0.5, net })
const sq = (w: number, h: number) => [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }]
const mk = (p: Partial<Board>): Board => ({
  name: 't', source: 'boardlab', thickness: 1.6, copperLayers: ['F.Cu', 'B.Cu'], copperThickness: { 'F.Cu': 0.035, 'B.Cu': 0.035 },
  outline: [sq(50, 30)], bbox: { minX: 0, minY: 0, maxX: 50, maxY: 30 }, graphics: [], texts: [], tracks: [], vias: [], zones: [], footprints: [], nets: [], warnings: [], ...p
})

// ---------- (a) Abwärtswandler: VIN 1, SW 2, VOUT 3, GND 4, FB 5
const nets = ['', 'VIN', 'SW', '+5V', 'GND', 'FB']
const buckParts = () => [
  fp('U1', 'TPS54360', 'Test:SO8', [smd('2', 10, 10, 1), smd('8', 10, 14, 2), smd('9', 11.5, 12, 4), smd('5', 11.5, 10, 5)]),
  fp('C1', '10u', 'Capacitor_SMD:C_1206', [smd('1', 6, 10, 1), smd('2', 6, 14, 4)]),
  fp('D1', 'SS34', 'Diode_SMD:D_SMA', [smd('1', 10, 18, 2), smd('2', 6, 18, 4)]),
  fp('L1', '10u', 'Inductor_SMD:L_1210', [smd('1', 14, 14, 2), smd('2', 18, 14, 3)]),
  fp('C2', '22u', 'Capacitor_SMD:C_1206', [smd('1', 18, 18, 3), smd('2', 20, 18, 4)])
]
const buck = mk({ nets, footprints: buckParts(), tracks: [tr(6, 10, 10, 10, 1), tr(10, 14, 10, 18, 2), tr(10, 14, 14, 14, 2), tr(6, 18, 6, 14, 4)] })
const ra = analyzeHotLoops(buck)
const a = ra.loops.find(l => l.ref === 'U1')
console.log(hotLoopMarkdown(ra).split('\n').map(l => '       ' + l).join('\n'))
ok(!!a && a.status === 'ok' && a.topology === 'buck' && !a.sync, 'U1 als Abwärtswandler mit Freilaufdiode erkannt')
ok(!!a && near(a.area, 32) && near(a.length, 24), `Schleife C1 → U1 → D1 → C1: ${a?.area.toFixed(2)} mm² (erwartet 32), Länge ${a?.length.toFixed(2)} mm (erwartet 24)`)
ok(!!a && a.parts.some(p => p.ref === 'C1' && p.role === 'C_in') && a.parts.some(p => p.ref === 'D1'), 'Rollen: C1 = C_in, D1 = Freilaufdiode')
ok(!!a && a.hints.some(h => /C1 \(C_in\) näher an Pin 2/.test(h)), 'Hinweis: C_in näher an Pin 2 (4 mm Zuleitung > 3 mm)')
ok(!!a && a.level === 'info' && a.estimated.some(e => /geschätzt/.test(e)), 'Bewertung 32 mm² zwischen den Richtwerten, als geschätzt gekennzeichnet')

// ---------- (b) Rückweg über B.Cu mit zwei Vias, Strom 2 A auf GND bekannt
const viaBuck = mk({
  nets, footprints: buckParts(),
  tracks: [tr(6, 10, 10, 10, 1), tr(10, 14, 10, 18, 2), tr(10, 14, 14, 14, 2), tr(6, 18, 7, 18, 4), tr(7, 18, 7, 14, 4, 'B.Cu'), tr(7, 14, 6, 14, 4)],
  vias: [{ at: { x: 7, y: 18 }, d: 0.6, drill: 0.3, net: 4 }, { at: { x: 7, y: 14 }, d: 0.6, drill: 0.3, net: 4 }],
  rules: { fab: 'x', clearance: 0.2, trackWidth: 0.2, viaDrill: 0.3, viaDia: 0.6, edge: 0.3, classes: [], netCurrent: { GND: 2 } }
})
const b = analyzeHotLoops(viaBuck).loops[0]
const gl = b.legs.find(l => l.net === 'GND')!
ok(gl.vias === 2 && gl.routed && gl.layers.includes('B.Cu'), `Rückweg über B.Cu: ${gl.vias} Lagenwechsel, verlegt`)
ok(b.hints.some(h => /mindestens 10 Vias/.test(h)), 'Hinweis nach AN-1149: 2 A / 200 mA = mindestens 10 Vias je Übergang')

// ---------- (c) Aufwärtswandler: VIN 1, SW 2, VOUT 3, GND 4
const boost = mk({
  nets: ['', 'VBAT', 'SW', '+12V', 'GND'],
  footprints: [
    fp('U2', 'MT3608', 'Test:Boost6', [smd('1', 30, 10, 2), smd('2', 30, 12, 4), smd('5', 28, 11, 1), smd('4', 28, 13, 1)]),
    fp('L2', '22u', 'Inductor_SMD:L_1210', [smd('1', 26, 6, 1), smd('2', 30, 6, 2)]),
    fp('D2', 'SS34', 'Diode_SMD:D_SMA', [smd('1', 38, 10, 3), smd('2', 34, 10, 2)]),
    fp('C3', '22u', 'Capacitor_SMD:C_1206', [smd('1', 38, 14, 3), smd('2', 34, 14, 4)]),
    fp('C4', '10u', 'Capacitor_SMD:C_1206', [smd('1', 24, 11, 1), smd('2', 24, 13, 4)])
  ],
  tracks: [tr(30, 10, 34, 10, 2), tr(30, 10, 30, 6, 2), tr(38, 10, 38, 14, 3), tr(34, 14, 30, 12, 4)]
})
const c = analyzeHotLoops(boost).loops[0]
ok(c?.status === 'ok' && c.topology === 'boost' && !c.sync && near(c.area, 28), `Aufwärtswandler U2 → D2 → C3 → U2: ${c?.area.toFixed(2)} mm² (erwartet 28)`)
ok(c?.parts.some(p => p.ref === 'C3' && p.role === 'C_out') && !c.parts.some(p => p.ref === 'C4'), 'C_out ist C3 (am Diodenausgang), nicht der Eingangskondensator C4')

// ---------- (d) nicht bestimmbar, Einbindung
const noL = mk({ nets, footprints: buckParts().filter(f => f.ref !== 'L1') })
const d = analyzeHotLoops(noL).loops[0]
ok(d?.status === 'unknown' && !!d.why && d.area === 0, `ohne Spule: nicht bestimmbar – ${d?.why}`)
const emc = analyzeEmc(buck)
ok(emc.hotLoops.length === 1 && emc.findings.some(f => /U1: Schaltschleife 32 mm²/.test(f.title) && !!f.source), 'EMV-Analyse enthält die Schleife als Befund mit Quelle')
const mcp = hotLoop(buck, {}) as { loops: { ref: string; area_mm2: number; determinable: boolean }[] }
ok(mcp.loops[0]?.ref === 'U1' && mcp.loops[0].area_mm2 === 32 && mcp.loops[0].determinable, 'MCP hot_loop liefert Fläche und Rollen')
let threw = false; try { hotLoop(buck, { ref: 'C1' }) } catch { threw = true }
ok(threw, 'hot_loop mit einem Nicht-Regler meldet einen Fehler')

// ---------- (e) Flächen
const P = (...v: number[]) => Array.from({ length: v.length / 2 }, (_, i) => ({ x: v[2 * i], y: v[2 * i + 1] }))
ok(near(enclosedArea(P(0, 0, 10, 10, 10, 0, 0, 10)), 50), `Acht in 10 × 10 mm: ${enclosedArea(P(0, 0, 10, 10, 10, 0, 0, 10))} mm² (zwei Dreiecke zu 25, vorher 0)`)
ok(near(enclosedArea(P(0, 0, 10, 0, 10, 6, 0, 6)), 60) && near(enclosedArea(P(0, 6, 10, 6, 10, 0, 0, 0)), 60), 'Rechteck 60 mm², Umlaufsinn egal')
{
  // Drudenfuß auf dem Kreis R = 10: Umlaufzahl 2 im inneren Fünfeck, 1 in den Zacken. Σ|w|·A = 5/2·R²·sin(144°) (Trapezformel, alle Umläufe gleichsinnig)
  const star = Array.from({ length: 5 }, (_, i) => ({ x: 10 * Math.cos(i * 0.8 * Math.PI), y: 10 * Math.sin(i * 0.8 * Math.PI) })), want = 250 * Math.sin(0.8 * Math.PI)
  ok(near(enclosedArea(star), want, 1e-9), `fünfzackiger Stern: ${enclosedArea(star).toFixed(4)} mm² (exakt ${want.toFixed(4)})`)
  const back = loopSurface([{ x: 0, y: 0, z: 0 }, { x: 10, y: 0, z: 0 }, { x: 10, y: 0, z: 0.2 }, { x: 0, y: 0, z: 0.2 }])
  ok(near(back.plan, 0) && near(back.total, 2), `Rückweg genau unter der Hinleitung, 10 mm lang, 0,2 mm tiefer: ${back.total.toFixed(2)} mm² (exakt 2)`)
  const low = loopSurface([{ x: 0, y: 0, z: 1.6 }, { x: 10, y: 0, z: 1.6 }, { x: 10, y: 5, z: 1.6 }, { x: 0, y: 5, z: 1.6 }])
  ok(near(low.total, 50) && near(low.upright, 0), 'Schleife ganz auf der Unterseite: nur die Draufsicht zählt')
}

// ---------- (f) Weg durch das Kupfer
const zone = (net: number, poly: { x: number; y: number }[], layer = 'F.Cu', holes: { x: number; y: number }[][] = []): Board['zones'][number] => { return { layer, net, polys: [poly], holes: [holes], filled: true } }
{
  const A = smd('1', 5, 2, 1), B = smd('1', 15, 2, 1), foot = [fp('C1', '', '', [A]), fp('U1', '', '', [B])]
  // Schlitz 1 mm breit von oben bis y = 7: kürzester Weg um seine beiden unteren Ecken = 2·√(4,5² + 5²) + 1
  const slot = mk({ nets: ['', 'GND'], footprints: foot, zones: [zone(1, P(0, 0, 9.5, 0, 9.5, 7, 10.5, 7, 10.5, 0, 20, 0, 20, 10, 0, 10))] }), w = copperPath(slot, 1, A, B)!, want = 2 * Math.hypot(4.5, 5) + 1
  ok(!!w && w.length > want * 0.995 && w.length < want * 1.02, `Schlitz: ${w?.length.toFixed(2)} mm um den Schlitz herum (exakt ${want.toFixed(2)}, Luftlinie 10,00)`)
  const split = mk({ nets: ['', 'GND'], footprints: foot, zones: [zone(1, P(0, 0, 9.5, 0, 9.5, 10, 0, 10)), zone(1, P(10.5, 0, 20, 0, 20, 10, 10.5, 10))] })
  ok(copperPath(split, 1, A, B) === undefined, 'zwei getrennte Flächen: kein Weg')
  // Loch 4 × 4 mm mitten im Weg (Freistellung): von (5, 5) über die Ecke
  const C = smd('1', 5, 5, 1), D = smd('1', 15, 5, 1), hole = mk({ nets: ['', 'GND'], footprints: [fp('C1', '', '', [C]), fp('U1', '', '', [D])], zones: [zone(1, P(0, 0, 20, 0, 20, 10, 0, 10), 'F.Cu', [P(8, 3, 12, 3, 12, 7, 8, 7)])] }), h = copperPath(hole, 1, C, D)!, hw = 2 * Math.hypot(3, 2) + 4
  ok(h.length > hw * 0.995 && h.length < hw * 1.02, `Freistellung 4 × 4 mm: ${h.length.toFixed(2)} mm (exakt ${hw.toFixed(2)}, vorher 10,00)`)
  // Halbkreis r = 5 um (10, 10); Abzweig trifft den Scheitel (10, 5). Innenrand r = 4,75: Weg liegt zwischen Innenrand und Mitte
  const E = smd('1', 5, 10, 1), F = smd('1', 10, 1, 1), arc = mk({ nets: ['', 'SW'], footprints: [fp('U1', '', '', [E]), fp('D1', '', '', [F])], tracks: [{ layer: 'F.Cu', a: { x: 5, y: 10 }, m: { x: 10, y: 5 }, b: { x: 15, y: 10 }, w: 0.5, net: 1 }, tr(10, 5, 10, 1, 1)] }), g = copperPath(arc, 1, E, F)
  ok(!!g && g.length < 2.5 * Math.PI + 4 && g.length > 4.75 * Math.PI / 2 + 3, `Abzweig mitten auf einem Bogen: ${g?.length.toFixed(2)} mm (Mittellinie ${(2.5 * Math.PI + 4).toFixed(2)}, vorher nicht verbunden)`)
  // Rückweg in der Nachbarlage: 4 Lagen, Fläche In1 in 0,2104 mm, Bohrungen je 0,5 mm neben den Pads
  const inner: Partial<Board> = { copperLayers: ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu'], copperThickness: { 'F.Cu': 0.035, 'In1.Cu': 0.0152, 'In2.Cu': 0.0152, 'B.Cu': 0.035 } }
  const via = (x: number, y: number, net = 1, span?: [string, string]) => ({ at: { x, y }, d: 0.6, drill: 0.3, net, ...(span ? { span } : {}) }) as Board['vias'][number]
  const plane = mk({ ...inner, nets: ['', 'GND'], footprints: foot, zones: [zone(1, P(0, 0, 20, 0, 20, 10, 0, 10), 'In1.Cu')], vias: [via(5.2, 2), via(14.8, 2)] }), v = copperPath(plane, 1, A, B)!, dz = 0.0175 + 0.2104 + 0.0076
  ok(v?.changes.length === 2 && v.changes[0].to === 'In1.Cu' && near(v.length, 10 + 2 * dz, 0.02), `über die Fläche in der Nachbarlage: ${v?.length.toFixed(2)} mm mit Bohrungstiefe aus dem Lagenaufbau (${(10 + 2 * dz).toFixed(2)})`)
  const blind = mk({ ...inner, nets: ['', 'GND'], footprints: foot, zones: [zone(1, P(0, 0, 20, 0, 20, 10, 0, 10), 'In2.Cu')], vias: [via(5.2, 2, 1, ['F.Cu', 'In1.Cu']), via(14.8, 2, 1, ['F.Cu', 'In1.Cu'])] })
  ok(copperPath(blind, 1, A, B) === undefined, 'Sackloch nur bis Innen 1 erreicht die Fläche auf Innen 2 nicht')
}

// ---------- (g) Bauteile
{
  const base = { nets, tracks: buck.tracks }, first = (b: Board) => analyzeHotLoops(b).loops.find(l => l.ref === 'U1')!
  // Zwei Pads mit derselben Nummer: das ferne steht zuerst
  const dup = buckParts(); dup[0].pads.unshift(smd('2', 30, 25, 1))
  ok(near(first(mk({ ...base, footprints: dup })).area, 32), 'doppelte Pad-Nummer: das nächste Pad zählt, nicht das erste der Liste')
  // Diode im Gehäuse mit drei Pads: Kathode auf der Fahne, das nahe Anodenpad steht hinten
  const dpak = buckParts(); dpak[2] = fp('D1', 'MBRD1045', 'Package_TO_SOT_SMD:TO-252', [smd('3', 25, 25, 4), smd('2', 10, 18, 2), smd('1', 6, 18, 4)])
  ok(near(first(mk({ ...base, footprints: dpak })).area, 32), 'Diode mit drei Pads auf zwei Netzen: nächste Pads')
  // Stecker CN1 zwischen VIN und GND näher am Regler ist kein Kondensator; nicht bestückter Kondensator auch nicht
  const plug = [...buckParts(), fp('CN1', 'Klemme', 'Conn', [smd('1', 9, 9, 1), smd('2', 9, 7, 4)]), { ...fp('C9', '100n', 'C', [smd('1', 9, 10.5, 1), smd('2', 8, 12, 4)]), dnp: true }]
  ok(first(mk({ ...base, footprints: plug })).parts.some(p => p.ref === 'C1'), 'Stecker CN1 und nicht bestückter C9 gelten nicht als Eingangskondensator')
  for (const v of ['PESD5V0S1BA', 'SMF24A', 'SMBJ24A', 'SMCJ33A', 'P6SMB36A', 'BZT52C5V1', 'MMSZ5231B']) {
    const l = first(mk({ ...base, footprints: [...buckParts(), fp('D2', v, 'Diode_SMD:D_SOD-123', [smd('1', 10, 15, 2), smd('2', 8, 15, 4)])] }))
    ok(l.parts.some(p => p.ref === 'D1') && !l.parts.some(p => p.ref === 'D2'), `Schutzdiode ${v} am Schaltknoten ist keine Freilaufdiode`)
  }
  ok(first(mk({ ...base, footprints: [...buckParts().filter(f => f.ref !== 'D1'), fp('D1', 'SS34', 'Diode_SMD:D_SMF', [smd('1', 10, 18, 2), smd('2', 6, 18, 4)])] })).parts.some(p => p.role === 'Freilaufdiode'), 'Schottky in der Bauform SMF bleibt Freilaufdiode')
  // Externe Transistoren: VIN (6,10) → Q1 (10,10)…(10,13) → Q2 (10,15)…(10,18) → GND (6,18)
  const q = [...buckParts().filter(f => f.ref !== 'D1' && f.ref !== 'U1'), fp('U1', 'TPS54360', 'Test:SO8', [smd('2', 20, 5, 1), smd('8', 20, 7, 2), smd('9', 21.5, 6, 4), smd('5', 21.5, 5, 5)]), fp('Q1', 'NMOS', 'Q', [smd('1', 11, 10, 5), smd('2', 10, 13, 2), smd('3', 10, 10, 1)]), fp('Q2', 'NMOS', 'Q', [smd('1', 11, 15, 5), smd('2', 10, 18, 4), smd('3', 10, 15, 2)])]
  // Der kürzeste Weg nimmt die Innenecke (6,25; 17,75) der 0,5 mm breiten Bahn: zwei Dreiecke zu 0,5 mm² weniger als die Mittellinie (32)
  const e = first(mk({ nets, footprints: q, tracks: [tr(6, 10, 10, 10, 1), tr(10, 13, 10, 15, 2), tr(10, 18, 6, 18, 4), tr(6, 18, 6, 14, 4)] }))
  ok(e.status === 'ok' && e.sync && near(e.area, 31, 0.1) && e.parts.some(p => p.ref === 'Q1' && p.role === 'oberer Schalter') && e.parts.some(p => p.ref === 'Q2' && p.role === 'unterer Schalter'), `externe Transistoren: Schleife über Q1 und Q2, ${e.area.toFixed(1)} mm² (erwartet 31)${e.why ?? ''}`)
  const shunt = q.map(f => f.ref === 'Q1' ? fp('Q1', 'NMOS', 'Q', [smd('1', 11, 10, 5), smd('2', 10, 13, 2), smd('3', 10, 10, 6)]) : f)
  ok(/Q1|Q2/.test(first(mk({ nets: [...nets, 'SENSE'], footprints: shunt })).why ?? ''), 'Transistor über einen Messwiderstand: nicht bestimmbar statt falscher Schleife')
  // Vias: 2 A brauchen 10 je Übergang. Sind zehn da, ist nichts zu melden
  const many = (n: number) => first({ ...viaBuck, vias: [18, 14].flatMap(y => Array.from({ length: n }, (_, i) => ({ at: { x: 7 + (i % 5) * 0.4, y: y + Math.floor(i / 5) * 0.4 }, d: 0.6, drill: 0.3, net: 4 }))) })
  ok(!many(10).hints.some(h => /wechselt/.test(h)) && many(4).hints.some(h => /4 Vias nebeneinander.*mindestens 10/.test(h)), 'parallele Vias werden gezählt: zehn genügen, vier nicht')
  // Importierte Füllung ohne Verweis auf die Vorgabe: gilt, wie sie ist (Schlitz bleibt), kein Neufüllen
  const gnd = { ...mk({ nets, footprints: buckParts(), tracks: buck.tracks.slice(0, 3) }), zones: [zone(4, P(2, 12, 5, 12, 5, 16, 7, 16, 7, 20, 2, 20)), zone(4, P(5, 13, 7, 13, 7, 14.6, 5, 14.6))], pours: [{ layer: 'F.Cu', net: 4, poly: sq(50, 30), priority: 0 }] } as unknown as Board
  const imp = first(gnd).legs.find(l => l.net === 'GND')!
  ok(imp.length > 4.5, `Import mit eigener Füllung: Rückweg ${imp.length.toFixed(2)} mm um den Schlitz, nicht 4,00 in neu gefülltem Kupfer`)
}

// ---------- Induktivität in der Ausgabe
ok(!!a?.inductance?.nH && a.inductance.basis!.lo! < a.inductance.nH && a.inductance.nH < a.inductance.basis!.hi! && /Induktivität \d/.test(hotLoopMarkdown(ra)), `Induktivität mit Bereich: ${a?.inductance?.nH?.toFixed(1)} nH`)
const open = analyzeHotLoops(mk({ nets, footprints: buckParts() })).loops[0]
ok(open.inductance?.nH === undefined && /Nicht verlegt/.test(open.inductance?.why ?? ''), 'unverlegt: keine Induktivität, sondern der Grund')

// ---------- optional: eigene Projekte
const dir = process.env.BOARDLAB_EASYEDA_DIR
if (!dir || !existsSync(dir)) console.log(`\nEigene Projekte: ${dir ? `${dir} nicht gefunden` : 'BOARDLAB_EASYEDA_DIR nicht gesetzt'} – übersprungen`)
else for (const f of readdirSync(dir).filter(n => /\.(epro2|epru|eprj2|zip|boardlab|kicad_pcb)$/i.test(n))) {
  try {
    const t0 = Date.now(), r = analyzeHotLoops(importBoard(f, new Uint8Array(readFileSync(join(dir, f)))))
    ok(true, `${f}: ${r.loops.map(l => `${l.ref} ${l.status === 'ok' ? `${l.area.toFixed(1)} mm²` : 'nicht bestimmbar'}`).join(', ') || 'kein Schaltregler'} (${Date.now() - t0} ms)`)
  } catch (e) { console.log(`       ${f}: nicht lesbar (${(e as Error).message.slice(0, 80)})`) }
}

console.log(failed ? `\n${failed} Fehler` : '\nalle Prüfungen bestanden')
process.exit(failed ? 1 : 0)
