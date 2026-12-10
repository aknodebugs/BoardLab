// Schleifenprüfung der Schaltregler (core/emc/hotLoop.ts):  npx tsx tests/hotLoop.ts
//   (a) Abwärtswandler mit Diode, alles auf F.Cu: Schleife = Rechteck 4 × 8 mm → 32 mm², Länge 24 mm, Hinweis C_in
//   (b) derselbe mit Rückweg über B.Cu (zwei Vias): Lagenwechsel gezählt, Hinweis mit Via-Zahl nach AN-1149 (Strom bekannt)
//   (c) Aufwärtswandler mit Diode: Fünfeck 28 mm²
//   (d) ohne Spule: „nicht bestimmbar" mit Grund; Einbindung in die EMV-Analyse und das MCP-Werkzeug
//   Optional: BOARDLAB_EASYEDA_DIR=<Ordner> prüft alle Projekte darin (ohne feste Erwartung, nur dass es durchläuft)
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Board, Footprint, Pad, Track } from '../src/core/model'
import { analyzeHotLoops, hotLoopMarkdown } from '../src/core/emc/hotLoop'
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
