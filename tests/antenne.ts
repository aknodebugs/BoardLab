// Antennenfeld der Funkmodule: Was darin liegt, muss auffallen, und Module mit Antennenbuchse dürfen keine Meldung auslösen.  npx tsx tests/antenne.ts
// Alle Platinen selbst gebaut. Modul 18 × 25,5 mm, Antenne auf den obersten 6 mm, wie beim ESP32-S3-WROOM-1 gezeichnet.
import './fixtures/heim'
import type { Ban, Board, Cutout, Footprint, Pad, Vec2 } from '../src/core/model'
import { rotate } from '../src/core/geom'
import { antennaArea, isAntenna } from '../src/core/design/place'
import { antennaRules } from '../src/core/review/antenna'
import { designReview, REVIEW_RULES } from '../src/core/review/review'
import { emptyBoard } from '../src/core/schematic/toBoard'
import { runDrc } from '../src/core/drc'
import { addHoleTool } from '../src/mcp/hand'
import { Session } from '../src/mcp/session'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const AT = { x: 40, y: 30 }
const pad = (num: string, x: number, y: number, at: Vec2, rot: number, s: Partial<Pad> = {}): Pad => { const q = rotate({ x, y }, rot); return { num, type: 'smd', shape: 'rect', at: { x: at.x + q.x, y: at.y + q.y }, local: { x, y }, rot, size: { x: 1.5, y: 0.9 }, rratio: 0, layers: ['F.Cu', 'F.Mask'], net: 1, ...s } }
const module = (value: string, lib: string, rot = 0, x: Partial<Footprint> = {}): Footprint => {
  const box = [{ x: -9, y: -12.75 }, { x: 9, y: -12.75 }, { x: 9, y: 12.75 }, { x: -9, y: 12.75 }], turn = (p: Vec2) => { const q = rotate(p, rot); return { x: AT.x + q.x, y: AT.y + q.y } }, g = (pts: Vec2[]) => ({ layer: 'F.Fab', w: 0.1, shape: { t: 'poly', pts } })
  return { ref: 'U1', value, lib, at: AT, rot, side: 'top', props: {}, dnp: false, tht: false, excludeFromBom: false, excludeFromPos: false, texts: [], models: [], localGraphics: [g(box)], graphics: [g(box.map(turn))], pads: Array.from({ length: 28 }, (_, i) => pad(String(i + 1), i < 14 ? -8.75 : 8.75, -5.3 + (i % 14) * 1.27, AT, rot)), ...x } as unknown as Footprint
}
const res = (at: Vec2, side: 'top' | 'bottom' = 'top', x: Partial<Footprint> = {}): Footprint => ({ ref: 'R1', value: '10k', lib: 'R:R_0603', at, rot: 0, side, props: {}, dnp: false, texts: [], models: [], localGraphics: [], graphics: [], pads: [pad('1', -0.8, 0, at, 0, { size: { x: 0.8, y: 0.9 }, layers: [side === 'top' ? 'F.Cu' : 'B.Cu'] }), pad('2', 0.8, 0, at, 0, { size: { x: 0.8, y: 0.9 }, layers: [side === 'top' ? 'F.Cu' : 'B.Cu'] })], ...x } as unknown as Footprint)
const ESP = 'EasyEDA:WIRELM-SMD_ESP32-S3-WROOM-1', S3 = 'ESP32-S3-WROOM-1-N8R8', FELD = { x: 40, y: 20 }
const board = (f: Footprint[], x: Partial<Board> = {}): Board => ({ ...emptyBoard('t', 80, 60), nets: ['', 'GND', 'SIG'], footprints: f, ...x })
const hit = (b: Board) => antennaRules(b).filter(f => f.severity === 'warn'), text = (b: Board) => hit(b).map(f => `${f.title}: ${f.detail.split(' im Antennenfeld')[0]}`).join() || 'nichts'
const all = [{ x: 0, y: 0 }, { x: 80, y: 0 }, { x: 80, y: 60 }, { x: 0, y: 60 }], line = (a: Vec2, b: Vec2, w = 0.25) => ({ a, b, w, layer: 'F.Cu', net: 2 }) as Board['tracks'][number], via = (x: number, y: number, d = 0.6) => ({ at: { x, y }, d, drill: 0.3, net: 1, layers: ['F.Cu', 'B.Cu'] }) as unknown as Board['vias'][number]

console.log('Was im Feld liegt')
{
  const m = module(S3, ESP); ok(!hit(board([m])).length, 'leeres Feld: still')
  const a = board([m, res(FELD)]), b = board([m, res(FELD, 'bottom')]); ok(/R1 \(oben\)/.test(text(a)) && hit(a)[0].refs!.includes('R1'), `Widerstand oben: ${text(a)}`); ok(/R1 \(unten\)/.test(text(b)), `Widerstand unten: ${text(b)}`)
  ok(hit(board([m, res(FELD, 'top', { dnp: true })])).length === 1, 'nicht bestückt bleiben die Lötflächen'); ok(!hit(board([m, res({ x: 40, y: 32 }, 'bottom')])).length, 'Widerstand unter der Abschirmung: still'); ok(!hit(board([m, res({ x: 55, y: 20 })])).length, 'Widerstand neben dem Modul: still')
  ok(designReview(a).some(f => f.rule === 'antenna-copper' && f.checked && f.limit) && REVIEW_RULES.includes('Antennenfeld der Funkmodule'), 'steht mit Regel und Grenze in der Entwurfsprüfung')
  // der Rand zählt mit: Mitte 0,3 mm neben dem Feld (rechte Kante x = 49)
  ok(hit(board([m], { tracks: [line({ x: 49.6, y: 18 }, { x: 49.6, y: 22 }, 2)] })).length === 1, 'breite Bahn ragt 0,4 mm hinein'); ok(!hit(board([m], { tracks: [line({ x: 49.3, y: 18 }, { x: 49.3, y: 22 }, 0.25)] })).length, 'schmale Bahn daneben: still')
  ok(hit(board([m], { vias: [via(49.2, 20, 0.8)] })).length === 1 && !hit(board([m], { vias: [via(49.6, 20, 0.6)] })).length, 'Via am Rand zählt nach seinem Durchmesser')
  const pour = { layer: 'B.Cu', net: 1, outline: all, clearance: 0.2, edgeClearance: 0.3, minWidth: 0.2, connect: 'relief', thermalGap: 0.3, spokeWidth: 0.3, removeIslands: true, priority: 0 } as unknown as NonNullable<Board['pours']>[number]
  ok(/noch nicht gefüllte Fläche auf B\.Cu/.test(text(board([m], { pours: [pour] }))), 'noch nicht gefüllte Massefläche wird genannt')
  const free = { layer: 'B.Cu', net: 1, polys: [all], holes: [[[{ x: 30, y: 16 }, { x: 50, y: 16 }, { x: 50, y: 24.5 }, { x: 30, y: 24.5 }]]], filled: true, pour: 0 }
  ok(!hit(board([m], { pours: [pour], zones: [free] })).length, 'gefüllte Fläche mit Aussparung: still')
}

console.log('Verbote gelten nur für ihre Art')
{
  const m = module(S3, ESP), cut = (...bans: Ban[]): Cutout => ({ layer: '*', poly: [{ x: 28, y: 14 }, { x: 52, y: 14 }, { x: 52, y: 24.6 }, { x: 28, y: 24.6 }], bans }), zone = { layer: 'B.Cu', net: 1, polys: [all], filled: true }, tr = [line({ x: 35, y: 20 }, { x: 45, y: 20 })], v = [via(40, 19)]
  ok(/Kupferfläche/.test(text(board([m], { zones: [zone], pourCutouts: [cut('track', 'via')] }))), 'Bahnen und Vias verboten, Fläche nicht: Die Fläche wird gemeldet'); ok(!hit(board([m], { zones: [zone], pourCutouts: [cut('pour')] })).length, 'Fläche verboten: meldet die Regelprüfung')
  const x = text(board([m], { tracks: tr, vias: v, pourCutouts: [cut('track')] })); ok(/Via/.test(x) && !/Leiterbahn/.test(x), `nur Bahnen verboten: ${x}`)
  ok(/Leiterbahn/.test(text(board([m], { tracks: tr, vias: v, pourCutouts: [cut('via')] }))), 'nur Vias verboten: Die Bahn wird gemeldet'); ok(/R1/.test(text(board([m, res(FELD)], { pourCutouts: [cut('track', 'via', 'pour')] }))), 'Bauteile nicht verboten: Der Widerstand wird gemeldet')
}

console.log('Welche Module eine Antenne haben')
{
  const is = (v: string, l = `EasyEDA:${v}`) => isAntenna(module(v, l))
  for (const v of ['ESP32-S3-WROOM-1U-N8', 'ESP32-WROOM-32UE-N4', 'ESP32-C3-MINI-1U-N4', 'ESP-07S', 'MDBT50Q-U1MV2', 'RFM95W', 'E22-900M30S', 'ESP32-S3-DevKitC-1']) ok(!is(v), `${v}: Antenne außen, keine Prüfung`)
  ok(!is('ESP32-S3-WROOM-1U-N8', 'RF_Module:ESP32-S3-WROOM-1'), 'U-Ausführung auf dem Footprint der Ausführung mit Antenne: Der Wert entscheidet')
  for (const v of [S3, 'ESP32-WROOM-32E', 'ESP-12F', 'ESP32-C3-MINI-1-N4', 'MDBT50Q-1MV2', 'BL654-SA', 'NINA-B306', 'E73-2G4M08S1C', 'HC-05', 'HM-10', 'RN4871']) ok(is(v), `${v}: Antenne auf dem Modul`)
  const flat = module('MDBT50Q-1MV2', 'x:MDBT50Q', 0, { graphics: [], localGraphics: [] }), l = antennaRules(board([flat])); ok(l.length === 1 && !!(l[0] as { unknown?: boolean }).unknown && /nicht geprüft/.test(l[0].title), 'Antennenseite nicht zu erkennen: nicht geprüft statt still')
}

console.log('Gedrehte Module')
for (const rot of [0, 45, 90, 180, 270, 330]) {
  const m = module(S3, ESP, rot), a = antennaArea(m)!, q = rotate({ x: 0, y: -10 }, rot), aus = rotate({ x: 12, y: -6 }, rot), size = Math.abs(a.reduce((s, p, i) => { const n = a[(i + 1) % a.length]; return s + p.x * n.y - n.x * p.y }, 0) / 2)
  ok(Math.abs(size - 18 * 6) < 6 && hit(board([m, res({ x: AT.x + q.x, y: AT.y + q.y })])).length === 1 && !hit(board([m, res({ x: AT.x + aus.x, y: AT.y + aus.y })])).length, `${rot}°: Feld ${size.toFixed(0)} mm², Teil darin gemeldet, daneben still`)
}
console.log('Anordnung zwischen Befestigungslöchern')
{
  // Feste Löcher mit Sperrzone: Das Modul muss samt Antennenfeld dazwischen passen; geht das oben nicht, an eine andere Kante
  for (const id of ['esp32s3', 'esp32c3', 'esp32c6', 'esp32wroom32', 'esp8266', 'picow']) {
    const got = ([[65, 50], [50, 80]] as const).map(([width, height]) => {
      const s = new Session(); s.newProject({ name: 'Loch', width, height, layers: 2 }); s.placeBlock({ id: 'ldo3v3' }); s.placeBlock({ id }); s.syncToBoard(); addHoleTool(s, { size: 'M3', corners: 4 }); s.autoPlace({})
      return runDrc(s.need()).violations.filter(v => v.severity === 'error' && v.kind !== 'open').map(v => v.text)
    })
    ok(!got.flat().length, `${id}: vier Löcher M3 auf 65 × 50 und 50 × 80 mm, nichts im Sperrbereich ${got.flat().join(' ')}`)
  }
  const s = new Session(); s.newProject({ name: 'Eng', width: 50, height: 50, layers: 2 }); s.placeBlock({ id: 'esp32s3' }); s.syncToBoard(); addHoleTool(s, { size: 'M3', corners: 4 })
  ok(/größere Platine/.test((s.autoPlace({}) as { warning?: string }).warning ?? ''), '50 × 50 mm mit vier Löchern ist für das 48 mm breite Antennenfeld zu klein: Es steht in der Antwort')
}
console.log(failed ? `\n${failed} Fehler` : '\nAntennenfeld: alles in Ordnung'); process.exit(failed ? 1 : 0)
