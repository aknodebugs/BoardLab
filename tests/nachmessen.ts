// Nachmessen und Feinschliff: Spalt der Paare, Wärme am MOSFET, Rückweg am Lagenwechsel und die KI-Werkzeuge dazu.
//   npx tsx tests/nachmessen.ts
import type { Board, Footprint, Pad, Track, Vec2 } from '../src/core/model'
import { runDrc } from '../src/core/drc'
import { analyzeEmc } from '../src/core/emc/analyze'
import { stitchVias } from '../src/core/edit/finish'
import { refillZones } from '../src/core/edit/pour'
import { gapWrong, pairGap } from '../src/core/edit/pairRun'
import { rulesOf, type DiffPair } from '../src/core/rules'
import { findSeed, seedOrigin } from '../src/core/parts/db'
import { Session } from '../src/mcp/session'
import { addTextTool, finishCopper, measureLayout, powerThermal, returnPaths } from '../src/mcp/layoutTools'

let failed = 0
const ok = (c: boolean, m: string) => { if (c) console.log('  ok  ' + m); else { failed++; console.log('  FEHLER  ' + m) } }
const throws = (f: () => unknown, re: RegExp) => { try { f(); return false } catch (e) { return re.test((e as Error).message) } }
const rect = (x0: number, y0: number, x1: number, y1: number): Vec2[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]
const pad = (num: string, x: number, y: number, net: number, thru = false): Pad => ({ num, type: thru ? 'thru' : 'smd', shape: 'rect', at: { x, y }, local: { x, y }, rot: 0, size: { x: 1, y: 0.4 }, rratio: 0, layers: thru ? ['F.Cu', 'B.Cu'] : ['F.Cu'], net, ...(thru ? { drill: { d: 0.3 } } : {}) }) as Pad
const fp = (ref: string, pads: Pad[], value = ''): Footprint => ({ ref, value, lib: '', at: { ...pads[0].at }, rot: 0, side: 'top', pads, graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false }) as unknown as Footprint
const N = ['', 'GND', 'USB_DP', 'USB_DM', '+5V', 'CANH', 'CANL']
const mk = (p: Partial<Board>, layers = ['F.Cu', 'B.Cu']): Board => ({ name: 't', source: 'boardlab', thickness: 1.6, copperLayers: layers, copperThickness: Object.fromEntries(layers.map(l => [l, 0.035])), outline: [rect(0, 0, 60, 40)], bbox: { minX: 0, minY: 0, maxX: 60, maxY: 40 }, graphics: [], texts: [], tracks: [], vias: [], zones: [], footprints: [], nets: N, warnings: [], ...p }) as Board
const line = (net: number, y: number, w = 0.2, layer = 'F.Cu', x0 = 5, x1 = 55): Track => ({ layer, a: { x: x0, y }, b: { x: x1, y }, w, net }) as Track
const usb: DiffPair = { name: 'USB', p: 'USB_DP', n: 'USB_DM', gap: 0.15 }
const paired = (dist: number, pair: DiffPair = usb, p = 2): Board => { const b = mk({ tracks: [line(p, 20), line(p + 1, 20 + dist)], footprints: [fp('J1', [pad('1', 5, 20, p), pad('2', 5, 20 + dist, p + 1)]), fp('U1', [pad('1', 55, 20, p), pad('2', 55, 20 + dist, p + 1)])] }); return { ...b, rules: { ...rulesOf(b), diffPairs: [pair] } } }
const gapText = (b: Board) => runDrc(b).violations.filter(v => /Spalt weicht/.test(v.text)).map(v => v.text)
const open = (b: Board) => { const s = new Session(); s.board = b; return s }

console.log('Spalt im Differenzpaar')
{
  const g = pairGap(paired(0.35), usb, 2, 3)
  ok(Math.abs(g.avg! - 0.15) < 1e-6 && g.off === 0 && !gapText(paired(0.35)).length, `Sollwert eingehalten: ${g.avg} mm, keine Meldung`)
  ok(gapText(paired(0.7)).some(t => /0,5 statt 0,15 mm/.test(t)), 'zu weit wird gemeldet: ' + gapText(paired(0.7))[0])
  ok(gapText(paired(0.35, { ...usb, gap: 0.5 })).some(t => /0,15 statt 0,5 mm/.test(t)), 'zu eng wird gemeldet')
  ok(!gapText(paired(0.37)).length, 'zwei Hundertstel sind Rundung')
  const can = (gap: number) => ({ name: 'CAN', p: 'CANH', n: 'CANL', gap }), c = paired(0.7, can(0.15), 5), own = Math.max(0.15, rulesOf(c).clearance)
  ok(!gapText(paired(0.7, can(own), 5)).length && gapText(paired(0.35, can(0.4), 5)).length === 1, 'CAN: nur ein selbst eingetragener Spalt zählt')
  ok(runDrc(paired(4)).violations.some(v => /nicht nebeneinander/.test(v.text)) && (measureLayout(open(paired(4)), {}) as any).pairs[0].gap_ok === false, 'ganz getrennt geführt wird erst recht gemeldet')
  const part = paired(0.35); part.tracks = [line(2, 20), line(3, 20.35, 0.2, 'F.Cu', 5, 14), line(3, 24, 0.2, 'F.Cu', 14, 55), { layer: 'F.Cu', a: { x: 14, y: 20.35 }, b: { x: 14, y: 24 }, w: 0.2, net: 3 } as Track, { layer: 'F.Cu', a: { x: 55, y: 20.35 }, b: { x: 55, y: 24 }, w: 0.2, net: 3 } as Track]
  ok(runDrc(part).violations.some(v => /nicht nebeneinander/.test(v.text)), 'ein gutes Stück am Anfang täuscht nicht über den Rest')
  ok(!gapText(paired(0.7, { ...usb, gap: 0.25, stdGap: 0.25 })).length && gapText(paired(0.7, { ...usb, gap: 0.3, stdGap: 0.25 })).length === 1, 'Voreinstellung der Datei ist keine Vorgabe, ein eigener Wert schon')
  // Voreinstellung: Die Weite ist kein Fehler, aber auch nicht „in Ordnung"; ein getrennt geführtes USB-Paar wird trotzdem gemeldet
  const std = { ...usb, gap: 0.25, stdGap: 0.25 }, m1 = (b: Board) => (measureLayout(open(b), {}) as any).pairs[0]
  ok(m1(paired(0.7, std)).gap_ok === null && /keine Vorgabe/.test(m1(paired(0.7, std)).gap_wanted_note) && m1(paired(0.45, std)).gap_ok === true, 'abweichender Spalt ohne Vorgabe: nicht beurteilt statt in Ordnung')
  ok(runDrc(paired(4, std)).violations.some(v => /nicht nebeneinander/.test(v.text)) && m1(paired(4, std)).gap_ok === false, 'getrennt geführtes USB-Paar mit Voreinstellung wird gemeldet')
  ok(!runDrc(paired(4, can(own), 5)).violations.some(v => /nicht nebeneinander/.test(v.text)), 'langsamer Bus ohne Vorgabe bleibt still')
  // Nur eine der beiden Bahnen macht einen Umweg: dasselbe Ergebnis, gleich welche
  const loop = (net: number, y: number, s: number): Track[] => { const L = (x0: number, y0: number, x1: number, y1: number): Track => ({ layer: 'F.Cu', a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, w: 0.2, net }) as Track; return [L(5, y, 30, y), L(30, y, 30, y + s * 15), L(30, y + s * 15, 30.5, y + s * 15), L(30.5, y + s * 15, 30.5, y), L(30.5, y, 55, y)] }
  const oneP = paired(0.35), oneN = paired(0.35); oneP.tracks = [...loop(2, 20, -1), line(3, 20.35)]; oneN.tracks = [line(2, 20), ...loop(3, 20.35, 1)]
  const far = [oneP, oneN].map(b => pairGap(b, usb, 2, 3).apart); ok(far[0] > 20 && Math.abs(far[0] - far[1]) < 1 && [oneP, oneN].every(b => runDrc(b).violations.some(v => /nicht nebeneinander/.test(v.text))), `Umweg der zweiten Bahn zählt wie der der ersten (${far.map(x => x.toFixed(1)).join(' und ')} mm)`)
  { const led = paired(0.7); led.nets = [...N]; led.nets[2] = 'LED+'; led.nets[3] = 'LED-'; led.rules = { ...led.rules!, diffPairs: [{ name: 'LED', p: 'LED+', n: 'LED-', gap: 0.15 }] }; ok(!gapText(led).length, 'LED+ und LED- sind kein Signalpaar') }
  const half = paired(0.35); half.tracks = [line(2, 20), line(3, 20.35, 0.2, 'F.Cu', 5, 20)]; const h = measureLayout(open(half), {}) as any
  ok(/noch nicht verlegt/.test(h.pairs[0].note) && !(finishCopper(open(half), { match_lengths: {} }) as any).changed, 'halb verlegt gilt nicht als verlegt und wird nicht verlängert')
  const c90 = (r: number, net: number): Track[] => { const q = Math.SQRT1_2 * r; return [{ layer: 'F.Cu', a: { x: 10 + r, y: 10 }, b: { x: 10, y: 10 + r }, m: { x: 10 + q, y: 10 + q }, w: 0.2, net }, { layer: 'F.Cu', a: { x: 10, y: 10 + r }, b: { x: 2, y: 10 + r }, w: 0.2, net }] as Track[] }
  const arc = mk({ tracks: [...c90(3, 2), ...c90(3.7, 3)] }), ag = pairGap(arc, usb, 2, 3); ok(Math.abs(ag.off - (3 * Math.PI / 2 + 8)) < 0.4, `Bögen zählen mit ihrer Länge: ${ag.off.toFixed(1)} mm (soll 12,7)`)
  const s = mk({ tracks: [line(2, 20, 0.2, 'F.Cu', 5, 8), line(3, 20.7, 0.2, 'F.Cu', 5, 8)], footprints: paired(0.7).footprints }); ok(!gapWrong(s, usb, pairGap(s, usb, 2, 3)), 'Auffächern am Pad zählt nicht')
}

console.log('Rückweg am Lagenwechsel')
{
  const L4 = ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu'], plane = (layer: string, net: number) => ({ layer, net, polys: [rect(0, 0, 60, 40)], filled: true }), v = (x: number, y: number, net: number) => ({ at: { x, y }, d: 0.5, drill: 0.25, net })
  const nets = [...N]; nets[2] = 'SPI_SCK'
  const b = (vias: Board['vias'], lower = 1, more: Footprint[] = []) => analyzeEmc(mk({ nets, tracks: [line(2, 20, 0.2, 'F.Cu', 5, 30), line(2, 20, 0.2, 'B.Cu', 30, 55)], vias: [v(30, 20, 2), ...vias], zones: [plane('In1.Cu', 1), plane('In2.Cu', lower)], footprints: more }, L4))
  ok(b([]).returnVias?.length === 1 && b([]).returnVias![0].near === undefined, 'ohne Masse-Via gemeldet')
  ok(b([v(31.5, 20, 1)]).returnVias?.length === 0 && b([v(31.5, 20, 1)]).returnChecked === 1, 'Masse-Via 1,5 mm daneben genügt')
  ok(Math.abs(b([v(40, 20, 1)]).returnVias![0].near! - 10) < 1e-6, 'eines in 10 mm Entfernung nicht')
  ok(b([v(31.5, 20, 1)], 4).returnVias?.length === 1 && b([], 4, [fp('C1', [pad('1', 30, 21, 1), pad('2', 31.5, 21, 4)])]).returnVias?.length === 0, 'zwischen zwei verschiedenen Flächen zählt nur ein Kondensator')
  // Um das Via ist jede Fläche ausgespart: Durch das Loch der oberen Fläche ist schon die untere zu sehen, die Bahn hängt trotzdem an der oberen
  const ring = (r: number) => Array.from({ length: 24 }, (_, i) => ({ x: 30 + r * Math.cos(i * Math.PI / 12), y: 20 + r * Math.sin(i * Math.PI / 12) })), hole = (layer: string, net: number, r: number) => ({ ...plane(layer, net), holes: [[ring(r)]] })
  const anti = (lower: number, more: Board['vias'], ro = 0.6, ru = 0.6) => analyzeEmc(mk({ nets, tracks: [line(2, 20, 0.2, 'F.Cu', 5, 30), line(2, 20, 0.2, 'B.Cu', 30, 55)], vias: [v(30, 20, 2), ...more], zones: [hole('In1.Cu', 1, ro), hole('In2.Cu', lower, ru)] }, L4))
  for (const [ro, ru] of [[0.6, 0.6], [1.2, 0.45], [0.45, 1.2], [1.5, 0.3], [0.3, 1.5]]) ok(anti(1, [], ro, ru).returnVias?.length === 1 && anti(1, [v(32, 20, 1)], ro, ru).returnVias?.length === 0, `Aussparung um das Via ${ro}/${ru} mm: gemeldet ohne, still mit Masse-Via`)
  // Das Via sitzt mitten auf der unteren Bahn (Abzweig), nicht an ihrem Ende
  const tee = (w: Board['vias']) => analyzeEmc(mk({ nets, tracks: [line(2, 20, 0.2, 'F.Cu', 5, 30), line(2, 20, 0.2, 'B.Cu', 10, 55)], vias: [v(30, 20, 2), ...w], zones: [plane('In1.Cu', 1), plane('In2.Cu', 1)] }, L4))
  ok(tee([]).returnChecked === 1 && tee([]).returnVias?.length === 1 && tee([v(31.5, 20, 1)]).returnVias?.length === 0, 'Abzweig mitten auf einer Bahn zählt als Lagenwechsel')
  nets[2] = 'STATUS'; ok(b([]).returnChecked === 0, 'langsame Signale bleiben still')
  nets[2] = 'SPI_SCK'
  const two = analyzeEmc(mk({ nets, tracks: [line(2, 20, 0.2, 'F.Cu', 5, 30), line(2, 20, 0.2, 'B.Cu', 30, 55)], vias: [v(30, 20, 2)], zones: [{ ...plane('F.Cu', 1), holes: [[rect(4, 19.7, 30.5, 20.3)]] }, { ...plane('B.Cu', 1), holes: [[rect(29.5, 19.7, 56, 20.3)]] }] })); ok(two.returnVias?.length === 0, 'zwei Lagen: Die Bahn wechselt in die Fläche, an der sie schon lag')
  const thru = analyzeEmc(mk({ nets, tracks: [line(2, 20, 0.2, 'F.Cu', 5, 30), line(2, 20, 0.2, 'B.Cu', 30, 55)], footprints: [fp('J9', [pad('1', 30, 20, 2, true)])], zones: [plane('In1.Cu', 1), plane('In2.Cu', 1)] }, L4)); ok(thru.returnChecked === 1 && thru.returnVias?.length === 1, 'Lagenwechsel an einem Durchsteckpad zählt auch')
  const same = analyzeEmc(mk({ nets: N, tracks: [line(2, 20, 0.2, 'F.Cu', 5, 30), line(2, 20, 0.2, 'In2.Cu', 30, 55)], vias: [v(30, 20, 2)], zones: [plane('In1.Cu', 1)] }, L4)); ok(same.returnVias?.length === 0, 'gleiche Bezugsfläche auf beiden Seiten: nichts zu melden')
}

console.log('Vias im Raster')
{
  const L4 = ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu'], pour = (layer: string, net: number) => ({ layer, net, outline: rect(0.5, 0.5, 59.5, 39.5), clearance: 0.2, edgeClearance: 0.3, minWidth: 0.2, connect: 'solid', thermalGap: 0.25, spokeWidth: 0.4, removeIslands: false, priority: 0 })
  const b = refillZones(mk({ pours: ['F.Cu', 'B.Cu', 'In1.Cu'].map(l => pour(l, 1)).concat(pour('In2.Cu', 4)) as unknown as Board['pours'] }, L4)).board, o = { net: 1, pitch: 6, d: 0.6, drill: 0.3, stagger: true }
  const r = stitchVias(b, { ...o, through: true }); ok(stitchVias(b, o).added === 0 && r.added > 20 && !runDrc(r.board).violations.some(v => v.kind === 'clearance' || v.kind === 'short'), `durch die Versorgungsfläche: ${r.added} Vias, kein Abstandsfehler`)
  { const l = stitchVias(r.board, { ...o, pitch: 80, through: true }); ok(l.added === 0 && !!l.reason && l.board === r.board, `Raster größer als die Platine: Die ${r.added} alten Vias bleiben stehen`) }
  const firm = refillZones({ ...b, pours: [...b.pours!, { ...pour('F.Cu', 4), outline: rect(10, 10, 50, 13), firm: true, priority: 5 }] as unknown as Board['pours'] }).board, fr = stitchVias(firm, { ...o, pitch: 2, through: true }).board.vias
  ok(fr.length > 50 && !fr.some(x => x.at.x > 10 && x.at.x < 50 && x.at.y > 10 && x.at.y < 13), 'Leistungsflächen und Außenlagen bleiben ganz')
  const s = open(b), t = finishCopper(s, { stitch: { net: 'GND' } }) as { changed: boolean; stitch: { added: number } }, n = s.board!.vias.length
  ok(t.changed && t.stitch.added === n, 'Werkzeug setzt sie')
  const less = finishCopper(s, { stitch: { net: 'GND', pitch: 20 } }) as { changed: boolean; stitch: { reason?: string } }; ok(!less.changed && s.board!.vias.length === n && /statt/.test(less.stitch.reason ?? ''), 'ein gröberes Raster nimmt keine Vias weg')
  ok(!(finishCopper(open(b), { stitch: { net: 'GND' }, dry_run: true }) as { changed: boolean }).changed, 'Vorrechnen ändert nichts')
}

console.log('Messen, Beschriften, Längen')
{
  const s = open(paired(0.7)), m = measureLayout(s, { nets: ['USB_DP'], pads: [['J1.1', 'U1.1']] }) as any
  ok(m.nets[0].length_mm === 50 && m.nets[0].widths_mm[0] === 0.2 && Math.abs(m.nets[0].nearest_copper.gap_mm - 0.3) < 1e-6 && m.nets[0].nearest_copper.to === 'USB_DM', 'Länge, Breite und nächstes fremdes Kupfer (Pad zu Pad 0,3 mm)')
  ok(m.pairs[0].gap_ok === false && Math.abs(m.pairs[0].gap_avg_mm - 0.5) < 1e-6 && m.pads[0].edge_mm === 49 && m.pads[0].center_mm === 50, 'Spalt des Paars und Abstand zweier Pads')
  ok(throws(() => measureLayout(s, { pads: [['J1.9', 'U1.1']] }), /J1\.9/) && throws(() => measureLayout(open(mk({})), {}), /Nichts zu messen/), 'falsche Angaben werden erklärt')
  const t = addTextTool(s, { items: [{ text: '+24V', x: 30, y: 10 }, { text: 'GND', x: 30, y: 30, side: 'bottom', size: 0.5 }] }) as any
  ok(t.added === 2 && s.board!.texts.length === 2 && s.board!.texts[1].mirror === true && /GND/.test(t.too_small), 'Texte auf beiden Seiten, zu kleine genannt')
  ok(throws(() => addTextTool(s, { items: [{ text: 'J1', x: 5, y: 20 }] }), /J1\.1/) && throws(() => addTextTool(s, { items: [{ text: 'X', x: 90, y: 5 }] }), /nicht auf der Platine/) && s.board!.texts.length === 2, 'auf Pads oder neben der Platine wird nichts gesetzt')
  ok(throws(() => addTextTool(s, { items: [{ text: 'VERSORGUNG 24V', x: 1, y: 5 }] }), /ragt über/) && (addTextTool(s, { items: [{ text: '+24V', x: 30, y: 10 }], dry_run: true }) as any).overlaps.length === 1, 'über den Rand wird abgelehnt, Text auf Text genannt')
  // Mehrere Zeilen, Zeichen ohne Schriftbild, Bezeichner der Bauteile, Pads auf verschiedenen Seiten
  const rows = 'EIN\n24 V\n5 A\nMAX', put = (b: Board, x: object) => addTextTool(open(b), { items: [x as never], dry_run: true }) as any
  ok(throws(() => put(mk({}), { text: rows, x: 30, y: 1.5 }), /ragt über/) && !put(mk({}), { text: 'EIN EIN EIN', x: 30, y: 1.5 }).overlaps, 'vier Zeilen brauchen vier Zeilen Höhe'); ok(put(mk({}), { text: rows, x: 3, y: 20 }).added === 1, 'und nur die Breite der längsten')
  ok(/✓/.test(put(mk({}), { text: '✓ OK', x: 30, y: 10, size: 0.85 }).not_printable ?? '') && !put(mk({}), { text: 'Ausgang 5 V ±10 %', x: 30, y: 10 }).not_printable, 'Zeichen, das die Schrift nicht hat, wird genannt')
  { const ref = { ...fp('R1', [pad('1', 30, 13, 1)]), texts: [{ layer: 'F.SilkS', text: 'R1', at: { x: 30, y: 10 }, rot: 0, size: 1, thickness: 0.15 }] } as unknown as Footprint; ok(/„R1"/.test((put(mk({ footprints: [ref] }), { text: '+24V', x: 30.5, y: 10 }).overlaps ?? []).join()) && !put(mk({ footprints: [ref] }), { text: '+24V', x: 40, y: 10 }).overlaps, 'Text auf dem Bezeichner eines Bauteils wird genannt') }
  { const two = (l: string) => (measureLayout(open(mk({ footprints: [fp('C1', [pad('1', 5, 5, 1)]), fp('C2', [{ ...pad('1', 5, 5, 2), layers: [l] }])] })), { pads: [['C1.1', 'C2.1']] }) as any).pads[0]; ok(/F\.Cu.*B\.Cu/.test(two('B.Cu').note ?? '') && two('B.Cu').edge_mm === 0 && !two('F.Cu').note, `Pads auf verschiedenen Seiten: ${two('B.Cu').note}`) }
  { const big = refillZones(mk({ outline: [rect(0, 0, 160, 120)], bbox: { minX: 0, minY: 0, maxX: 160, maxY: 120 }, pours: ['F.Cu', 'B.Cu'].map(l => ({ layer: l, net: 1, outline: rect(1, 1, 159, 119), clearance: 0.2, edgeClearance: 0.3, minWidth: 0.2, connect: 'solid', thermalGap: 0.25, spokeWidth: 0.4, removeIslands: false, priority: 0 })) as unknown as Board['pours'] })).board, t0 = Date.now(), q = stitchVias(big, { net: 1, pitch: 0.9, d: 0.4, drill: 0.2, stagger: true }), ms = Date.now() - t0; ok(q.added > 15000 && ms < 3000, `feines Raster auf großer Platine: ${q.added} Vias in ${(ms / 1000).toFixed(1)} s`) }
  const one = measureLayout(open(mk({ footprints: [fp('H1', [pad('1', 5, 5, 1)])] })), { nets: ['GND'] }) as any; ok(one.nets[0].routed === null, 'ein einzelnes Pad ist nicht „verlegt"')
  const twin = measureLayout(open(mk({ footprints: [fp('S1', [pad('1', 5, 5, 1), pad('1', 40, 5, 1), pad('2', 43, 5, 2)])] })), { pads: [['S1.1', 'S1.2']] }) as any; ok(twin.pads[0].center_mm === 3 && /nächste/.test(twin.pads[0].note), 'gleiche Padnummern: das nächste Pad')
  addTextTool(s, { remove: ['GND'] }); ok(s.board!.texts.map(x => x.text).join() === '+24V' && throws(() => addTextTool(s, { remove: ['XYZ'] }), /XYZ/), 'Text entfernen')
  const base = paired(2), u = open({ ...base, tracks: [line(2, 20), { ...line(3, 22), b: { x: 50, y: 22 } }, { ...line(3, 22), a: { x: 50, y: 22 }, b: { x: 52, y: 24 } }, { ...line(3, 24), a: { x: 52, y: 24 }, b: { x: 53, y: 24 } }, { ...line(3, 24), a: { x: 53, y: 24 }, b: { x: 55, y: 22 } }] as Track[] })
  const l = finishCopper(u, { match_lengths: {} }) as any; ok(l.changed && l.match_lengths.nets[0].net === 'USB_DP' && l.match_lengths.nets[0].reached, `kürzere Leitung verlängert: ${l.match_lengths.nets[0].before_mm} → ${l.match_lengths.nets[0].after_mm} mm`)
  ok(finishCopper(open(paired(2)), { teardrops: true }).changed === true && throws(() => finishCopper(u, {}), /Angeben/), 'Tropfen setzen; ohne Auftrag eine Erklärung')
}

console.log('Strom & Wärme und Rückweg als Werkzeug')
{
  const b = mk({ tracks: [line(4, 20, 1)], footprints: [fp('J1', [pad('1', 5, 20, 4)]), fp('U1', [pad('1', 55, 20, 4)])] }), run = (amps: number) => powerThermal(open(b), { nets: [{ net: '+5V', from: ['J1.1'], to: [{ pads: ['U1.1'], amps }] }] }) as any
  const p = run(2), n = p.nets[0], soll = 1000 * 2 * 1.78e-8 * 0.05 / (0.001 * 35e-6)
  ok(p.steady_state && Math.abs(n.worst_drop_mv - soll) < 0.12 * soll, `Spannungsabfall ${n.worst_drop_mv} mV, von Hand ${soll.toFixed(0)} mV`)
  ok(n.copper_max_c > 25 && p.board_max_c > 25 && Math.abs(n.tightest.a_per_mm2 - 57) < 12, `Stromdichte ${n.tightest.a_per_mm2} A/mm² (von Hand 57), Kupfer ${n.copper_max_c} °C`)
  ok(/Rückleitung/.test(p.return_missing) && !p.nets[0].problem, 'fehlende Rückleitung wird genannt')
  // Diode im Weg: Ihr Verlust folgt dem angegebenen Strom, nicht der Vorgabe in den Regeln
  const di = mk({ nets: ['', '+5V', 'VOUT', 'GND'], tracks: [line(1, 20, 1, 'F.Cu', 5, 28), line(2, 20, 1, 'F.Cu', 32, 55)], footprints: [fp('J1', [pad('1', 5, 20, 1)]), { ...fp('D1', [pad('1', 32, 20, 2), pad('2', 28, 20, 1)]), value: 'SS34', lib: 'Diode_SMD:D_SMA' }, fp('J2', [pad('1', 55, 20, 2)])] })
  const hot = (amps: number, rule?: number) => (powerThermal(open({ ...di, ...(rule ? { rules: { ...rulesOf(di), netCurrent: { '+5V': rule, VOUT: rule } } } : {}) }), { nets: [{ net: '+5V', from: ['J1.1'], to: [{ pads: ['D1.2'], amps }] }, { net: 'VOUT', from: ['D1.1'], to: [{ pads: ['J2.1'], amps }] }] }) as any).parts?.find((x: any) => x.ref === 'D1')?.power_w ?? 0
  const w = [hot(2), hot(2, 0.2), hot(0.2, 2)]; ok(w[0] > 0.6 && w[0] < 1.2 && Math.abs(w[1] - w[0]) < 1e-6 && w[2] < 0.15, `Verlust der Diode folgt dem angegebenen Strom: ${w.join(' / ')} W`)
  ok(throws(() => powerThermal(open(b), { nets: [{ net: '+5V', from: ['J1.1'], to: [{ pads: ['J1.1'], amps: 1 }] }] }), /zugleich/), 'Quelle und Last am selben Pad: Fehler statt 0 W')
  const cutOff = powerThermal(open({ ...b, tracks: [line(4, 20, 1, 'F.Cu', 5, 20)] }), { nets: [{ net: '+5V', from: ['J1.1'], to: [{ pads: ['U1.1'], amps: 1 }] }] }) as any; ok(/nicht verbunden/.test(cutOff.nets[0].problem) && cutOff.nets[0].copper_max_c === undefined, 'nicht verbunden: keine Temperatur')
  ok(/nicht verlegt/.test((returnPaths(open(paired(0.35)), { nets: ['CANH'] }) as any).not_checked[0]), 'Rückweg eines unverlegten Netzes gilt nicht als geprüft')
  const x = run(60); ok(x.steady_state === false && /unbrauchbar/.test(x.warning) && x.board_max_c === undefined, 'viel zu viel Strom: keine Temperatur, sondern eine Warnung')
  ok(throws(() => powerThermal(open(b), {}), /Weder Ströme/) && throws(() => powerThermal(open(b), { nets: [{ net: 'GND', from: ['J1.1'], to: [{ pads: ['U1.1'], amps: 1 }] }] }), /\+5V/), 'fehlende und falsche Angaben werden erklärt')
  ok((returnPaths(open(mk({})), {}) as any).checked === false && (returnPaths(open(paired(0.35)), {}) as any).totals.no_plane > 0, 'Rückweg: ohne Bahnen nicht geprüft, ohne Fläche mit Ort gemeldet')
}

console.log('Verwandte Typen')
{
  const a = findSeed('AP63200WU-7')!, o = seedOrigin(a, 'vinMax').source; ok(a.like === 'AP63200' && /AP63203, angewandt auf AP63200/.test(o), o)
  ok(['AP63203WU', 'AO3400A', 'AO3401A', '2N7002', 'IRFZ44NPBF'].every(t => findSeed(t) && findSeed(t)!.like === undefined), 'der eigene Typ und seine Endungen gelten nicht als verwandt')
  const like = (t: string) => findSeed(t)?.like, own = ['SN74LVC07A', 'SN74LVC07ADR', '7805', 'LM7805', 'L7805', 'L7805C', 'L7805CV', 'L7805ACV', 'UA7805', 'UA7805CKCS', 'MC7805CT', 'KA7805A', 'L7905CV', 'LM78M05', 'IRF540NS', 'LMR33630ADDAR', 'CH32V003F4P6'].filter(t => !findSeed(t) || like(t)); ok(!own.length, `mit Herstellerkürzel oder Bauform bleibt es derselbe Typ${own.length ? ': ' + own.map(t => `${t} → ${like(t)}`).join(', ') : ''}`)
  const kin = [['LMR33635', 'LMR33635'], ['IRF540Z', 'IRF540Z'], ['IRF540', 'IRF540'], ['IRFZ44V', 'IRFZ44V'], ['CH32V103C8T6', 'CH32V103'], ['74LVC06A', '74LVC06'], ['L7812CV', 'L7812CV'], ['LM7912CT', 'LM7912CT']].filter(([t, w]) => like(t) !== w); ok(!kin.length, `verwandte Typen werden mit ganzem Namen genannt${kin.length ? ': ' + kin.map(([t]) => `${t} → ${like(t)}`).join(', ') : ''}`)
}

console.log(failed ? `\n${failed} FEHLER` : '\nNachmessen: alles in Ordnung')
process.exit(failed ? 1 : 0)
