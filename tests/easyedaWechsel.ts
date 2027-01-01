// Wechsel zwischen EasyEDA Pro und BoardLab ohne EasyEDA: Umrechnung, Übertragung, Vergleich zweier Runden und die Werkzeuge gegen einen
// nachgestellten EasyEDA-Server (gleiche Leitung und Antwortform wie easyeda-pro.exe --mcp stdio).  Start: npx tsx tests/easyedaWechsel.ts
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { unzipSync } from 'fflate'
import { basename, dirname, join } from 'node:path'
import { allChanges, compareRounds, copperFor, drcPoints, ercPoints, fromEasy, keepOwn, looseTerminals, movedParts, otherChanges, pointKey, polyFor, sameBoard, sameLayout, toEasy, type EasyPart, type Point } from '../src/core/easyeda/wechsel'
import { importBoard } from '../src/core/importBoard'
import { moveFootprint, rotateFootprint } from '../src/core/edit/edit'
import type { Board } from '../src/core/model'
import { routePairs } from '../src/core/edit/route/pair'
import { forRouting } from '../src/core/rules'
import { runDrc } from '../src/core/drc'
import { routeMetrics } from '../src/core/quality/routeMetrics'
import { antennaRules } from '../src/core/review/antenna'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const near = (a: number, b: number, e = 1e-3) => Math.abs(a - b) < e
type D = Record<string, unknown>
let tick = 0
const row = (type: string, id: string, d: D) => JSON.stringify({ type, id, ticket: ++tick }) + '||' + JSON.stringify(d) + '|'
const head = (docType: string, uuid: string) => JSON.stringify({ type: 'DOCHEAD' }) + '||' + JSON.stringify({ docType, uuid, client: '' }) + '|'
const pad = (num: string, x: number) => ({ layerId: 1, num, centerX: x, centerY: 0, padAngle: 0, hole: null, defaultPad: { padType: 'RECT', width: 30, height: 30, radius: 0 } })
const LAYERS: [number, string][] = [[1, 'TOP'], [2, 'BOTTOM'], [3, 'TOP_SILK'], [4, 'BOT_SILK'], [11, 'OUTLINE'], [12, 'MULTI']]
const SAFE = [[4.0157], [5.9843, 5.9843], [5.9843, 5.9843, 5.9843], [5.9843, 5.9843, 5.9843, 5.9843], [5.9843, 5.9843, 5.9843, 5.9843, 5.9843], [5.9843, 5.9843, 5.9843, 5.9843, 5.9843, 5.9843], [5.9843, 5.9843, 5.9843, 5.9843, 5.9843, 5.9843, 5.9843]]
const part = (id: string, ref: string, x: number, y: number, nets: [string, string]) => [row('COMPONENT', id, { layerId: 1, x, y, angle: 0 }), row('ATTR', id + 'f', { parentId: id, key: 'Footprint', value: 'fp' }), row('ATTR', id + 'd', { parentId: id, key: 'Designator', value: ref }), ...nets.map((n, i) => row('PAD_NET', `["PAD_NET","${id}","${i + 1}","p${i + 1}"]`, { padNet: n }))]
const line = (id: string, net: string, l: number, a: number[], w = 10) => row('LINE', id, { netName: net, layerId: l, startX: a[0], startY: a[1], endX: a[2], endY: a[3], width: w })
const pcbText = (r2x: number, lines: string[]) => [head('FOOTPRINT', 'fp'), row('PAD', 'p1', pad('1', -40)), row('PAD', 'p2', pad('2', 40)), head('PCB', 'pc'), ...LAYERS.map(([id, layerType]) => row('LAYER', `["LAYER",${id}]`, { layerId: id, layerType, use: true })),
  row('RULE', '["RULE","SAFE","std"]', { ruleState: 'DEFAULT', ruleContext: { unit: 'mm', safeSpacing: [{ layerId: 1, isOpen: true, content: SAFE }] } }),
  row('POLY', 'rand', { layerId: 11, width: 10, path: ['R', 0, 0, 2000, 1400, 0, 0] }), row('NET', '["NET","A"]', {}), row('NET', '["NET","B"]', {}), ...part('c1', 'R1', 500, -500, ['A', 'B']), ...part('c2', 'R2', r2x, -500, ['B', 'A']), ...lines].join('\n')

async function main() {
  const tmp = mkdtempSync(join(tmpdir(), 'wechsel-')), dir = join(tmp, 'Muster'), path = join(dir, 'Muster.eprj3'), pcb = join(dir, 'pcb', 'PCB1.epcb2')
  mkdirSync(join(dir, 'pcb'), { recursive: true }); mkdirSync(join(dir, 'sch'))
  writeFileSync(path, JSON.stringify({ name: 'Muster', format: 'folder', profile: { boards: { b: { title: 'Board1', pcb: 'pc' } }, pcbs: { pc: { title: 'PCB1' } } } }))
  const text = pcbText(1000, [line('l1', 'B', 1, [540, -500, 960, -500])]); writeFileSync(pcb, text)
  const board = importBoard('PCB1.epcb2', new TextEncoder().encode(text)) as Board, R = (b: Board, ref: string) => b.footprints.findIndex(f => f.ref === ref)
  try {
    console.log('Maße')
    const e = toEasy({ x: 25.4, y: 12.7 }); ok(e.x === 1000 && e.y === -500 && near(fromEasy(1000, -500).x, 25.4) && near(fromEasy(1000, -500).y, 12.7), 'mm und mil, y gespiegelt')
    ok(polyFor([{ x: 0, y: 0 }, { x: 2.54, y: 0 }, { x: 2.54, y: 2.54 }]).join() === '0,0,L,100,0,100,-100,0,0', 'Vieleck geschlossen, in der Schreibweise von EasyEDA')
    ok(R(board, 'R1') >= 0 && near(board.footprints[R(board, 'R2')].at.x, 25.4) && board.tracks.length === 1, 'Musterplatine gelesen')
    ok(near(board.rules!.clearance, 0.102) && near(board.rules!.clearanceStd ?? 0, 0.152), 'geprüft wird mit dem kleinsten, verlegt mit dem größten Abstand der Datei')

    console.log('Anordnung zurückgeben')
    const easy: EasyPart[] = [{ ref: 'R1', x: 500, y: -500, rot: 0, layer: 1 }, { ref: 'R2', x: 990, y: -500, rot: 0, layer: 1 }]
    ok(movedParts(board, board, easy).parts.length === 0, 'nichts bewegt, nichts zu tun')
    const i2 = R(board, 'R2'), m = movedParts(board, moveFootprint(board, i2, { x: 2.54, y: 0 }), easy).parts
    ok(m.length === 1 && m[0].ref === 'R2' && near(m[0].x, 1090, 0.01) && near(m[0].y, -500, 0.01), 'verschoben; der andere Ankerpunkt in EasyEDA ist berücksichtigt')
    const t = movedParts(board, rotateFootprint(board, i2, 90), easy).parts[0]
    ok(near(t.rot, 90) && near(t.x, 1000, 0.01) && near(Math.abs(t.y + 500), 10, 0.01), 'gedreht: Der Versatz dreht mit')
    ok(movedParts({ ...board, footprints: board.footprints.slice(0, 1) }, board, easy).unknown.length === 1, 'Teil, das EasyEDA nicht kennt, wird genannt')

    console.log('Kupfer zurückgeben')
    const tr = board.tracks[0], more: Board = { ...board, tracks: [...board.tracks, { ...tr, layer: 'In1.Cu' }, { ...tr, a: { x: 1, y: 1 }, b: { x: 1.001, y: 1 } }, { ...tr, a: { x: 0, y: 0 }, m: { x: 1, y: 1 }, b: { x: 2, y: 0 } }], vias: [{ at: { x: 5, y: 5 }, d: 0.6, drill: 0.3, net: tr.net }, { at: { x: 6, y: 5 }, d: 0.6, drill: 0.3, net: tr.net, span: ['F.Cu', 'In1.Cu'] }] }
    const c = copperFor(more, []), w = c.lines[0][6]
    ok(c.lines[0][0] === 'B' && c.lines[0][1] === 1 && w * 0.0254 >= tr.w - 1e-9, 'Bahn mit Netz und Lage, Breite nie abgerundet')
    ok(c.arcs === 1 && c.lines.length > 3 && c.vias.length === 1 && c.skipped.length === 2, 'Bogen als Geraden; fehlende Lage und Sackloch werden genannt')
    ok(!c.lines.some(l => Math.hypot(l[4] - l[2], l[5] - l[3]) < 0.1), 'Krümel, die EasyEDA verwirft, fehlen')
    ok(copperFor(more, [15]).lines.some(l => l[1] === 15), 'Innenlage nach der Kennung in EasyEDA')
    const mid = { x: (tr.a.x + tr.b.x) / 2, y: tr.a.y }, split: Board = { ...board, tracks: [{ ...tr, b: mid }, { ...tr, a: mid }, { ...tr }] }
    ok(!sameLayout(board, split).length && !sameLayout(split, board).length, 'geteilte und doppelte Bahnen sind dasselbe Kupfer')
    ok(sameLayout(board, { ...board, tracks: [{ ...tr, b: mid }] }).some(x => /fehlen in EasyEDA/.test(x)) && sameLayout(board, { ...board, tracks: [{ ...tr, w: tr.w / 2 }] }).length > 0, 'fehlendes Stück und schmalere Bahn fallen auf')
    ok(keepOwn({ ...board, netVolts: { A: { min: 5, nom: 5, max: 5, source: 'nutzer' } } }, board).netVolts?.A.nom === 5, 'eigene Angaben überstehen das Neuladen')

    console.log('Was beim Abgleich verloren ginge')
    {
      const shift = (l: { x: number; y: number }[]) => l.map(p => ({ x: p.x + 1, y: p.y })), T = { layer: 'F.SilkS', text: 'RX', at: { x: 1, y: 1 }, rot: 0, size: 1, thickness: 0.15, mirror: false }, area = { layer: 'B.Cu', net: 1, outline: board.outline[0], clearance: 0.2, edgeClearance: 0.3, minWidth: 0.2, connect: 'relief', thermalGap: 0.3, spokeWidth: 0.3, removeIslands: true, priority: 0 } as unknown as NonNullable<Board['pours']>[number]
      const twin = importBoard('PCB1.epcb2', new TextEncoder().encode(text)) as Board, r1 = board.footprints[R(board, 'R1')]
      ok(!allChanges(board, twin).length && !allChanges(board, board).length, 'zweimal gelesen ist dasselbe')
      for (const [name, b, re] of [
        ['neues Bauteil', { ...board, footprints: [...board.footprints, { ...r1, ref: 'R9' }] }, /R9 fehlt in EasyEDA/], ['gelöschtes Bauteil', { ...board, footprints: board.footprints.slice(1) }, /nur in EasyEDA/], ['neue Fläche', { ...board, pours: [area] }, /Fläche A auf B\.Cu fehlt in EasyEDA/],
        ['Umriss', { ...board, outline: board.outline.map(shift) }, /Umriss/], ['Ausschnitt', { ...board, outline: [...board.outline, shift(board.outline[0])] }, /Ausschnitt: 1 fehlt/], ['Text', { ...board, texts: [...board.texts, T] }, /„RX" fehlt/], ['Netz am Pad', { ...board, footprints: board.footprints.map(f => f === r1 ? { ...f, pads: f.pads.map((p, i) => i ? p : { ...p, net: 0 }) } : f) }, /Netz am Pad anders: R1\.1/],
        ['Loch', { ...board, footprints: [...board.footprints, { ...r1, ref: '', lib: 'Loch' }] }, /Loch/], ['Lagenzahl', { ...board, copperLayers: ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu'] }, /4 Kupferlagen/], ['Sperrbereich', { ...board, pourCutouts: [{ layer: 'F.Cu', poly: board.outline[0] }] }, /Sperrbereich/],
        ...([['Bestellnummer', { props: { ...r1.props, LCSC: 'C1' } }], ['nicht bestücken', { dnp: !r1.dnp }], ['nicht in der Bestückungsliste', { excludeFromPos: !r1.excludeFromPos }]] as [string, object][]).map(([n, o]) => [n, { ...board, footprints: board.footprints.map(f => f === r1 ? { ...f, ...o } : f) }, /Angaben am Bauteil anders.*: R1$/])
      ] as [string, Board, RegExp][]) ok(re.test(otherChanges(b, board).join('; ')), `${name} fällt auf`)
      const via = { at: { x: 5, y: 5 }, d: 0.6, drill: 0.3, net: 1 }; ok(sameLayout({ ...board, vias: [{ ...via, span: ['F.Cu', 'In1.Cu'] }] }, { ...board, vias: [via] }).length === 1, 'Via mit anderen Lagen fällt auf')
      { const on = { ...board, pours: [area] }, off = (o: object) => otherChanges({ ...board, pours: [{ ...area, ...o }] }, on).join('; '); ok(/^Fläche A auf B\.Cu: Einstellungen anders$/.test(off({ clearance: 0.3 })) && /Einstellungen/.test(off({ connect: 'solid' })) && off({}) === '', 'geänderte Einstellungen einer Fläche fallen auf, eine gleiche Fläche nicht') }
      { const gnd = { ...board, pours: [area] }, solid: Board = { ...board, pours: [{ ...area, solidDrill: 1.2 }] }; ok(!allChanges(solid, gnd).length && looseTerminals(solid, gnd).length === 1 && !looseTerminals(solid, solid).length && !looseTerminals(gnd, gnd).length, 'vom Anordnen voll angebundene Klemmen sperren den Abgleich nicht, werden aber genannt') }
      ok(!otherChanges({ ...board, footprints: board.footprints.map(f => ({ ...f, props: Object.fromEntries(Object.entries(f.props).reverse()) })) }, board).length, 'andere Reihenfolge der Felder ist keine Änderung')
      ok(!otherChanges({ ...board, pours: [area] }, board, () => true).length, 'Flächen, die gleich übertragen werden, zählen nicht')
      ok(sameBoard(board, twin) && !sameBoard(board, { ...board, footprints: board.footprints.map((f, i) => ({ ...f, ref: 'X' + i })) }), 'zweite Platine im selben Projekt wird erkannt')
    }

    console.log('Runden')
    const P = (text: string, level: Point['level'] = 'error'): Point => ({ from: 'x', level, text })
    ok(pointKey(P('Bahn A ↔ R1 Pad 2: 0,072 mm, verlangt 0,102 mm')) === pointKey(P('Bahn A ↔ R1 Pad 2: 0,09 mm, verlangt 0,102 mm')) && pointKey(P('R1 offen')) !== pointKey(P('R2 offen')) && pointKey(P('3V3 offen')) !== pointKey(P('5V offen')), 'anderer Messwert ist derselbe Befund, anderes Teil oder Netz nicht')
    const one = compareRounds(null, [P('a'), P('b')]), two = compareRounds(one.round, [P('b'), P('c')])
    ok(two.round.n === 2 && two.fixed.join() === 'a' && two.fresh[0].text === 'c' && two.stayed[0].text === 'b', 'behoben, neu, geblieben')
    const same = [1, 2, 3].map(i => P(`Bahn A ↔ Pad: 0,0${i} mm, verlangt 0,2 mm`)), many = compareRounds(null, same); ok(many.fresh.length === 1 && /\(3-mal\)$/.test(many.fresh[0].text) && compareRounds(many.round, same.slice(0, 1)).stayed.length === 1, 'dreimal derselbe Verstoß: einmal genannt, mit der Zahl')
    ok(copperFor({ ...board, vias: [{ ...(board.vias[0] ?? { net: 0, d: 0.6, drill: 0.3 }), at: { x: 5, y: 5 }, span: ['B.Cu', 'F.Cu'] }] }, []).vias.length === 1, 'Via von unten nach oben angegeben ist ein normales Via')
    const er = ercPoints([{ rule: 'ONENETNAME', type: 'warn', net: 'GND、3V3', items: [] }, { rule: 'CHECKFLOATPIN', type: 'warn', net: '', items: ['U1.1'] }, { rule: 'CHECKFLOATPIN', type: 'warn', net: '', items: ['U1.2'] }])
    ok(er[0].level === 'error' && /GND und 3V3/.test(er[0].text) && er.length === 2 && /U1\.1, U1\.2/.test(er[1].text), 'zwei Netznamen an einer Leitung sind ein Fehler; offene Pins stehen zusammen')
    const dr = drcPoints([{ type: 'SMD Pad to Track', rule: 'Clearance Error', a: 'Track (VBUS): e292', b: 'SMD Pad (GND): e6e36', is: '0.072mm', min: '>= 0.152mm', layer: 'Top Layer', x: 100, y: -50 }])[0]
    ok(dr.text === 'Leiterbahn (VBUS) ↔ Pad (GND): 0,072mm, verlangt >= 0,152mm' && near(dr.at!.x, 25.4) && near(dr.at!.y, 12.7), 'Fundstelle von EasyEDA in mm und auf Deutsch')
    const top = (rule: string, min: string) => drcPoints([{ type: 'Track to Track', rule, a: '', b: '', is: '5mm', min, layer: '', x: 0, y: 0 }])[0].level
    ok(top('Differential Pair Error', '<=0.254mm') === 'warn' && top('Hole Size Error', '<=6.3mm') === 'error' && top('Differential Pair Error', '>= 0.1mm') === 'error', 'nur der Längenunterschied im Paar ist eine Warnung, andere Höchstwerte bleiben Fehler')

    console.log('Antennenfeld')
    const S = 1.5, rf = { ref: 'U1', value: 'ESP32-C3-MINI-1-N4', lib: 'EasyEDA:WIRELM-SMD_ESP32-C3-MINI-1', at: { x: 20, y: 15 }, rot: 0, side: 'top', props: {}, dnp: false, texts: [], models: [], localGraphics: [], graphics: [{ layer: 'F.SilkS', w: 0.1, shape: { t: 'poly', pts: [{ x: 14, y: 5 }, { x: 26, y: 5 }, { x: 26, y: 22 }, { x: 14, y: 22 }] } }],
      pads: Array.from({ length: 16 }, (_, i) => { const x = i < 8 ? 14.5 : 25.5, y = 11 + (i % 8) * S; return { num: String(i + 1), type: 'smd', shape: 'rect', at: { x, y }, local: { x: x - 20, y: y - 15 }, size: { x: 0.8, y: 0.6 }, rot: 0, layers: ['F.Cu'], net: 0 } }) } as unknown as Board['footprints'][number]
    const all = [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 35 }, { x: 0, y: 35 }], withRf = (polys: Board['zones'][number]['polys'], holes?: Board['zones'][number]['holes']): Board => ({ ...board, outline: [all], footprints: [rf], tracks: [], vias: [], zones: [{ layer: 'B.Cu', net: 1, polys, ...(holes ? { holes } : {}), filled: true }] })
    ok(antennaRules(withRf([all])).some(f => f.rule === 'antenna-copper' && /B\.Cu/.test(f.detail)), 'Massefläche unter der Antenne fällt auf')
    ok(!antennaRules(withRf([all], [[[{ x: 13, y: 4 }, { x: 27, y: 4 }, { x: 27, y: 10.8 }, { x: 13, y: 10.8 }]]])).length, 'freigehaltenes Feld ist in Ordnung')

    console.log('Mehrere Paare nebeneinander')
    {
      // Vier Paare aus einer Pinreihe schräg hinüber zu einer zweiten: passt nur, wenn die Reihenfolge stimmt
      const names = ['CK', 'D0', 'D1', 'D2'], nets = ['', ...names.flatMap(n => [`${n}_P`, `${n}_N`])], at = (x0: number, y: number) => nets.slice(1).map((_, i) => ({ x: x0 + i * 0.5, y }))
      const fp = (ref: string, l: { x: number; y: number }[]): Board['footprints'][number] => ({ ref, value: ref, lib: 'x:' + ref, at: l[3], rot: 0, side: 'top', props: {}, dnp: false, texts: [], models: [], localGraphics: [], graphics: [], pads: [...l, ...l.map(q => ({ x: q.x, y: q.y + (ref === 'U1' ? -4 : 4) }))].map((q, i) => ({ num: String(i + 1), type: 'smd', shape: 'rect', at: q, local: { x: 0, y: 0 }, size: { x: 0.25, y: 0.6 }, rot: 0, layers: ['F.Cu'], net: i < 8 ? i + 1 : 0 })) }) as unknown as Board['footprints'][number]
      const base: Board = { ...board, nets, tracks: [], vias: [], zones: [], pours: [], outline: [[{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 30 }, { x: 0, y: 30 }]], bbox: { minX: 0, minY: 0, maxX: 40, maxY: 30 }, footprints: [fp('U1', at(24, 8)), fp('U2', at(10, 18))] }
      const list = names.map(n => ({ name: n, p: n + '_P', n: n + '_N', gap: 0.2, width: 0.127 }))
      for (const order of [list, [...list].reverse(), [list[1], list[3], list[0], list[2]]]) { const r = routePairs({ ...base, rules: { ...board.rules!, diffPairs: order } }, { nets: nets.map((_, i) => i), via: { d: 0.6, drill: 0.3 } }); ok(r.legs.length === 4 && r.legs.every(l => l.ok), `${order.map(x => x.name).join(', ')}: alle vier als Paar`) }
    }

    console.log('Schnelle Leitungen und Steckkäfig')
    {
      const F = (ref: string, lib: string, at: [number, number][], net: (i: number) => number, type: 'smd' | 'thru' = 'smd', size = 0.5): Board['footprints'][number] => ({ ref, value: ref, lib, at: { x: at[0][0], y: at[0][1] }, rot: 0, side: 'top', props: {}, dnp: false, texts: [], models: [], localGraphics: [], graphics: [], pads: at.map(([x, y], i) => ({ num: String(i + 1), type, shape: 'rect', at: { x, y }, local: { x: x - at[0][0], y: y - at[0][1] }, size: { x: size, y: size }, rot: 0, layers: type === 'smd' ? ['F.Cu'] : ['*.Cu'], net: net(i), ...(type === 'thru' ? { drill: { d: size / 2 } } : {}) })) }) as unknown as Board['footprints'][number]
      const nets = ['', 'GND', 'TD_P', 'TD_N'], base: Board = { ...board, nets, zones: [], pours: [], vias: [], outline: [[{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 40 }, { x: 0, y: 40 }]], bbox: { minX: 0, minY: 0, maxX: 60, maxY: 40 }, tracks: [2, 3].map(n => ({ a: { x: 10, y: 10 * (n - 1) }, b: { x: 50, y: 10 * (n - 1) }, w: 0.158, layer: 'F.Cu', net: n })) }
      const ends = (lib: string): Board => ({ ...base, footprints: [F('U1', 'x:IC', [[10, 10], [10, 20]], i => i + 2), F('J1', lib, [[50, 10], [50, 14]], i => i ? 1 : 2), F('J2', lib, [[50, 20], [50, 24]], i => i ? 1 : 3)] })
      const m = (lib: string) => routeMetrics(ends(lib)); ok(m('x:CONN-SMD_KH-SMA-KE8-G').pairs[0]?.apart === true && m('x:CONN-SMD_KH-SMA-KE8-G').pairRun.value === null && m('x:PIN').pairRun.value === 0, 'jede Leitung an eigener Koaxbuchse: nicht als Paar bewertet, an Stiften schon')
      const ring = Array.from({ length: 12 }, (_, i): [number, number] => [10 + (i % 6) * 4, i < 6 ? 5 : 20]), plug = Array.from({ length: 20 }, (_, i): [number, number] => [14 + (i % 10) * 0.8, i < 10 ? 9 : 16])
      const both = (cage: string) => runDrc({ ...base, tracks: [], footprints: [F('J2', cage, ring, () => 1, 'thru', 1.5), F('J1', 'x:CONN-SMD_SFP-20P', plug, () => 1)] }).violations.filter(v => v.kind === 'overlap').length
      ok(both('x:TH_SFP-01L') === 0 && both('x:Halter') === 1, 'SFP-Käfig über seinem Stecker gehört so, ein fremdes Teil darüber nicht')
      const r: Board = { ...base, rules: { ...board.rules!, edge: 0.254, edgeStd: 0.3 } }; ok(forRouting(r).rules!.edge === 0.3 && forRouting({ ...r, rules: { ...r.rules!, edgeStd: undefined, clearanceStd: undefined } }).rules!.edge === 0.254, 'verlegt wird mit dem Kantenabstand, den die Datei für Bahnen nennt')
    }

    console.log('Bestand')
    {
      const { askStock, stockText } = await import('../src/mcp/stock'), home = join(tmp, 'lager'), dir2 = join(home, 'online', 'jlc-parts'); process.env.BOARDLAB_HOME = home; mkdirSync(dir2, { recursive: true })
      writeFileSync(join(dir2, 'C11.json'), JSON.stringify({ componentCode: 'C11', componentModelEn: 'X', stockCount: 42, componentLibraryType: 'base', componentPrices: [{ startNumber: 1, productPrice: 0.5 }] }))
      const got = await askStock(['C11', 'C11']); ok(got.C11?.stock === 42 && Object.keys(got).length === 1, 'Bestand aus der Antwort, jede Nummer einmal')
      ok(stockText(got.C11) === '42 Stück, basic, ab 0.5 $' && stockText(null) === 'bei JLCPCB nicht geführt' && stockText(undefined) === 'keine Antwort', 'nicht geführt und keine Antwort sind zweierlei')
      // dieselbe Nummer in zwei Zeilen der Stückliste: 42 am Lager reichen für je 25, zusammen nicht
      const { Session } = await import('../src/mcp/session'), s = new Session(), two: Board = { ...board, footprints: board.footprints.map((f, i) => ({ ...f, value: i ? '100nF' : '100n', props: { ...f.props, LCSC: 'C11' } })) }
      s.newProject({ name: 'Lager' }); s.board = two; const st = await s.askStock(25)
      ok(st.available === false && /42 von 50/.test(JSON.stringify(st.short)) && st.short!.length === 1, 'dieselbe Nummer in zwei Zeilen: Die Mengen zählen zusammen')
      const has = () => !!(s as unknown as { catalog?: object }).catalog, was = has(); s.newProject({ name: 'Anderes' }); ok(was && !has(), 'neues Projekt: Der Bestand des vorigen gilt dort nicht')
    }

    console.log('Werkzeuge')
    const fake = join(tmp, 'easyeda.cjs'), log = join(tmp, 'log.jsonl'), answers = join(tmp, 'antworten.json')
    writeFileSync(fake, `const fs = require('fs'), rl = require('readline').createInterface({ input: process.stdin })
const say = (id, o) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(o) }] } }) + '\\n')
rl.on('line', l => { const m = JSON.parse(l); if (m.method === 'initialize') return process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: '2025-03-26', capabilities: {}, serverInfo: { name: 'x', version: '1' } } }) + '\\n'); if (m.id === undefined) return
  const { path, input } = m.params.arguments, A = JSON.parse(fs.readFileSync(${JSON.stringify(answers)}, 'utf8'))
  if (path === 'activate') return say(m.id, { ok: true, data: { status: 'activated' } }); if (path === 'session.list') return say(m.id, { ok: true, data: A.sessions }); if (path === 'open') { fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ open: input }) + '\\n'); return say(m.id, { ok: true, data: { sessionId: /boardlab-pruefung-/.test(input.path || '') ? 'kopie' : A.stuck && !input.headless ? 'klemmt' : 's1' } }) }
  if (path === 'session.close') fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ close: input.session }) + '\\n')
  if (!input.code) return say(m.id, { ok: true, data: {} })
  const k = Object.keys(A.code).find(k => input.code.includes(k)); fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ k, args: input.args }) + '\\n')
  if (A.write && A.write[k]) for (const [f, t] of Object.entries(A.write[k])) fs.writeFileSync(f, t)
  if (input.session === 'klemmt' || A.stuck === 'nutzer') return say(m.id, { ok: false, error: { code: 'X', message: 'Die Platine wird in EasyEDA nicht fertig geladen.' } })
  if (!k) return say(m.id, { ok: false, error: { code: 'X', message: 'unbekannter Code' } }); if (typeof A.code[k] === 'string' && A.code[k][0] === '!') return say(m.id, { ok: false, error: { code: 'X', message: A.code[k].slice(1) } }); say(m.id, { ok: true, data: input.session === 'kopie' && A.kopie ? A.kopie : A.code[k] }) })
rl.on('close', () => process.exit(0))`)
    process.env.BOARDLAB_EASYEDA = fake; process.env.BOARDLAB_HOME = join(tmp, 'heim')
    const { registerEasyTools } = await import('../src/mcp/easyedaTools'), { Session } = await import('../src/mcp/session'), { findEasy, Easy, installedDirs, localDrives, hitKeys, regText, HOW } = await import('../src/mcp/easyeda/link')
    const tools = new Map<string, (a: never) => unknown>(), s = new Session(), reg = (set: Map<string, unknown>) => ((n: string, _d: string, _s: object, run: unknown) => { set.set(n, run) }) as never
    registerEasyTools(reg(tools), s)
    const run = async (n: string, a: object = {}) => { try { return { r: await tools.get(n)!(a as never) as never as Record<string, never>, e: '' } } catch (x) { return { r: {} as Record<string, never>, e: (x as Error).message } } }
    const LISTK = 'return { boards: boards.map', CHECKK = 'const r = { erc: null', PUSHK = 'const place = await put(A.parts', STATEK = 'if (A.save &&', SCHK = 'const out = { removed: []', calls = () => readFileSync(log, 'utf8').trim().split('\n').map(l => JSON.parse(l) as { k?: string; args: { parts: unknown[]; lines: unknown[]; nets: unknown }; open?: object })
    const st = { parts: [{ ref: 'R1', x: 500, y: -500, rot: 0, layer: 1 }, { ref: 'R2', x: 1000, y: -500, rot: 0, layer: 1 }], tracks: 1, vias: 0, pours: [], inner: [] }
    const set = (o: object = {}) => writeFileSync(answers, JSON.stringify({ sessions: [], code: { [LISTK]: { boards: [{ name: 'Board1', schematic: true, pcb: true }] }, [CHECKK]: { erc: [], drc: [], drcTotal: 0, notes: [] }, [STATEK]: st, [SCHK]: { removed: [], placed: [], connected: 2, unchanged: 0, renamed: [], problems: [], parts: [], erc: [] }, [PUSHK]: { place: { moved: 1, missing: [], locked: [] }, removed: 1, created: 1, tracks: 1, vias: 0 } }, ...o }))
    set(); writeFileSync(log, '')
    ok(findEasy() === fake && [...tools.keys()].length === 5, 'EasyEDA gefunden, fünf Werkzeuge')
    {
      // Installationsorte: übliche Ordnernamen, der Ort aus der Registrierung, andere Laufwerke; nie ein Netzlaufwerk
      const pf = join(tmp, 'Programme'), put = (...p: string[]) => { const d = join(...p); mkdirSync(d, { recursive: true }); return d }, env = { ProgramFiles: pf } as NodeJS.ProcessEnv
      ok(process.platform !== 'win32' || findEasy(env, () => 'gesucht') === 'gesucht', 'nicht an den üblichen Orten: weitersuchen')
      const exe = join(put(pf, 'EasyEDA PRO'), 'easyeda-pro.exe'); writeFileSync(exe, ''); ok(process.platform !== 'win32' || findEasy(env, () => '').toLowerCase() === exe.toLowerCase(), 'Ordner „EasyEDA PRO" gefunden')
      const regDump = ['HKEY_LOCAL_MACHINE\\X\\Uninstall\\{1}_is1', '    Inno Setup: App Path    REG_SZ    K:\\Werkzeug\\EDA', '    DisplayName    REG_SZ    EasyEDA Pro 4.1.140', '    InstallLocation    REG_SZ    K:\\Werkzeug\\EDA\\', '', 'HKEY_CURRENT_USER\\X\\Uninstall\\b', '    DisplayName    REG_SZ    EasyEDA Pro', '    UninstallString    REG_SZ    "D:\\Meine Programme\\Eda\\unins000.exe" /SILENT', '', 'HKEY_LOCAL_MACHINE\\X\\Uninstall\\c', '    DisplayName    REG_SZ    Anderes Programm', '    InstallLocation    REG_SZ    C:\\Anderes', '    ModifyPath    REG_SZ    \\\\server\\easyeda'].join('\r\n')
      ok(installedDirs(regDump).join('|') === 'K:\\Werkzeug\\EDA\\|K:\\Werkzeug\\EDA|D:\\Meine Programme\\Eda', 'Ort aus der Registrierung, nur von EasyEDA, auch ohne InstallLocation')
      ok(hitKeys('\r\nHKEY_LOCAL_MACHINE\\X\\a\r\n    DisplayName    REG_SZ    EasyEDA Pro\r\n    Publisher    REG_SZ    EasyEDA\r\n\r\nHKEY_LOCAL_MACHINE\\X\\b b\r\n    DisplayName    REG_SZ    EasyEDA\r\n\r\nSuchvorgang abgeschlossen: 3 gefunden.').join('|') === 'HKEY_LOCAL_MACHINE\\X\\a|HKEY_LOCAL_MACHINE\\X\\b b', 'nur die Treffer der Suche werden ganz gelesen')
      ok(regText(Buffer.from([0x4d, 0x81, 0x6c, 0x6c, 0x65, 0x72])) === 'Müller' && regText(Buffer.from('Müller')) === 'Müller', 'Umlaute im Pfad: Zeichensatz der Konsole und UTF-8')
      ok(localDrives('    \\DosDevices\\C:    REG_BINARY    00\r\n    \\DosDevices\\K:    REG_BINARY    01\r\n    \\??\\Volume{ab}    REG_BINARY    02').join() === 'C:\\,K:\\', 'Laufwerke dieses Rechners')
      ok(/4\.1\.128 oder neuer/.test(HOW) && /BOARDLAB_EASYEDA/.test(HOW), 'neuere Versionen gelten nicht als fehlend')
    }
    { const none = new Map<string, unknown>(); process.env.BOARDLAB_EASYEDA = 'aus'; registerEasyTools(reg(none), s); ok(none.size === 1 && none.has('easyeda_project'), 'ohne EasyEDA nur eines, das den Weg erklärt'); process.env.BOARDLAB_EASYEDA = fake }
    ok(/Noch kein EasyEDA-Projekt/.test((await run('easyeda_check')).e), 'ohne Projekt: sagt, was zuerst kommt')
    ok(/Bindestrich/.test((await run('easyeda_project', { action: 'create', name: 'Mein Projekt' })).e), 'unbrauchbarer Name wird abgelehnt, bevor EasyEDA etwas tut')
    ok(/\.eprj3/.test((await run('easyeda_project', { action: 'open', path: pcb })).e), 'nur der Projektordner geht')
    ok((await run('easyeda_project', { action: 'open', path })).r.opened === path && calls().some(c => c.open), 'Projekt geöffnet')
    ok(/zwei Netzen/.test((await run('easyeda_schematic', { nets: { A: ['R1.1'], B: ['R1.1'] } })).e) && !calls().some(c => c.k === SCHK), 'ein Pin in zwei Netzen: nichts geändert')
    ok((await run('easyeda_schematic', { nets: { A: ['R1.1', 'R2.2'] } })).r.connected === 2, 'Netze gehen an EasyEDA')
    const save = join(tmp, 'heim', 'easyeda'); ok(existsSync(save) && readdirSync(save).some(d => existsSync(join(save, d, 'sicherung')) && readdirSync(join(save, d, 'sicherung')).length === 1), 'vorher liegt eine Sicherung da')
    const k1 = await run('easyeda_check'); ok(k1.r.round === 1 && s.board?.footprints.length === 2 && Array.isArray(k1.r.findings), 'Prüfung: Platine offen, erste Runde')
    {
      // EasyEDA setzt um, BoardLab prüft: Ändernde Werkzeuge und das Übertragen gehen nur, wenn der Nutzer es ausdrücklich will
      const { EASY_LOCKED } = await import('../src/mcp/easyedaTools')
      ok(/gehört zu EasyEDA.*easyeda_board/.test(s.easyLock!('route_all') ?? '') && /easyeda_schematic/.test(s.easyLock!('schematic_apply') ?? '') && s.easyLock!('run_checks') === undefined && s.easyLock!('set_net_rules') === undefined, 'Verlegen und Schaltplan in BoardLab gesperrt, Prüfen und Regeln frei')
      ok(/nur prüft|prüft nur/.test((await run('easyeda_push')).e), 'Übertragen ohne ausdrücklichen Wunsch: nein')
      const file = s.file; s.file = join(tmp, 'x.boardlab'); ok(!!s.easyLock!('route_all'), 'auch nach dem Speichern als .boardlab bleibt es die Platine von EasyEDA'); s.file = file
      s.docs++; s.file = join(tmp, 'y.boardlab'); ok(s.easyLock!('route_all') === undefined, 'ein anderes Projekt in BoardLab ist frei'); s.docs--; s.file = file
      const { registerTools } = await import('../src/mcp/tools'), names: [string, boolean][] = [], probe = new Session()
      registerTools({ registerTool: (n: string, c: { annotations: { readOnlyHint: boolean } }) => { names.push([n, c.annotations.readOnlyHint]); return {} }, server: { setRequestHandler() { /* nur die Liste */ } } } as never, probe, {})
      // Neue Werkzeuge müssen sich hier entscheiden: ändert es die Platine (EASY_LOCKED) oder nicht?
      const free = new Set(['new_project', 'open_project', 'save_project', 'snapshot', 'datasheet_import', 'accept_warning', 'guided_review', 'review_board', 'set_check', 'set_rules', 'set_net_class', 'set_net_color', 'build_design', 'export_fab', 'thermal_compare', 'connector_check', 'set_stackup', 'set_diff_pair', 'set_net_current', 'set_net_voltage', 'set_net_rules', 'enclosure', 'easyeda_project', 'easyeda_schematic', 'easyeda_board', 'easyeda_check', 'easyeda_push'])
      const open = names.filter(([n, ro]) => !ro && !free.has(n) && !EASY_LOCKED.has(n)).map(([n]) => n); ok(!open.length && [...EASY_LOCKED].every(n => names.some(([x]) => x === n)), 'jedes ändernde Werkzeug ist gesperrt oder mit Absicht frei: ' + open.join())
      await run('easyeda_project', { action: 'open', path, boardlab_edits: true }); ok(s.easyLock!('route_all') === undefined, 'mit boardlab_edits darf BoardLab ändern')
    }
    {
      // Vorgaben gehören zum Projekt: Eine neue Sitzung hat sie wieder und sagt es, eine gelöschte kommt nicht zurück
      const fresh = async () => { const t = new Map<string, (a: never) => unknown>(), s2 = new Session(); registerEasyTools(reg(t), s2); await t.get('easyeda_project')!({ action: 'open', path } as never); const r = await t.get('easyeda_check')!({} as never) as { restored?: string }; return { s2, said: r.restored ?? '' } }
      const net = s.board!.nets.find(n => n)!, bare = await fresh(); ok(!bare.said && !bare.s2.board!.netVolts, 'ohne Vorgaben kommt nichts dazu')
      s.setNetVoltage({ net, volts: 24 }); s.setNetCurrent({ net, current: 3 }); s.setStackup({ outer_um: 70 })
      const a = await fresh(); ok(/1 Spannung, 1 Strom.*Lagenaufbau/.test(a.said) && a.s2.board!.netVolts?.[net]?.nom === 24 && a.s2.board!.rules?.netCurrent?.[net] === 3 && a.s2.board!.copperThickness['F.Cu'] === 0.07, 'neue Sitzung: Spannung, Strom und Lagenaufbau sind wieder da: ' + a.said)
      ok(a.s2.untouched(a.s2.board!), 'und gelten nicht als ungespeicherte Änderung')
      s.setNetVoltage({ net }); s.setNetCurrent({ net }); s.setStackup({ outer_um: 35 }); const c = await fresh(); ok(!c.s2.board!.netVolts?.[net] && !/Spannung|Strom/.test(c.said), 'gelöschte Vorgaben bleiben gelöscht')
      {
        // Ein Netz ist nicht mehr zu finden: Die Vorgabe liegt sichtbar zurück, übersteht andere Änderungen und geht nur auf Wunsch weg
        const { dirOf } = await import('../src/easyeda/stand'), files = () => readdirSync(dirOf(path)).filter(f => /^stand.*json$/.test(f)).map(f => join(dirOf(path), f)), held = () => (JSON.parse(readFileSync(join(dirOf(path), 'stand.json'), 'utf8')) as { inputs?: { waiting?: { netVolts?: Record<string, { nom: number }> } } }).inputs?.waiting?.netVolts?.TOT?.nom
        const keep = files().map(f => [f, readFileSync(f, 'utf8')] as const); for (const [f, t] of keep) writeFileSync(f, JSON.stringify({ ...JSON.parse(t), inputs: { netVolts: { TOT: { min: 33, nom: 33, max: 33, source: 'nutzer' } }, pins: { TOT: ['X9.1'] } } }))
        const open = async () => { const t = new Map<string, (a: never) => unknown>(), s2 = new Session(); registerEasyTools(reg(t), s2); await t.get('easyeda_project')!({ action: 'open', path } as never); return { s2, check: async (o = {}) => await t.get('easyeda_check')!(o as never) as { not_restored?: string } } }
        const a = await open(), r1 = await a.check(); ok(/TOT \(33 V\)/.test(r1.not_restored ?? '') && held() === 33, 'Netz nicht zu finden: genannt und zurückgelegt'); a.s2.setNetVoltage({ net, volts: 5 }); ok(held() === 33, 'eine andere Vorgabe geändert: Zurückgelegtes bleibt gespeichert')
        ok(/TOT/.test((await a.check()).not_restored ?? '') && /TOT/.test((await (await open()).check()).not_restored ?? ''), 'nächste Prüfung und nächste Sitzung nennen es wieder'); const d = await (await open()).check({ drop_waiting: true }); ok(!d.not_restored && held() === undefined, 'mit drop_waiting ist es weg')
        for (const [f, t] of keep) writeFileSync(f, t)
      }
      // Urteile allein genügen, um gespeichert zu werden
      s.board = { ...s.board!, judged: [{ id: 'U1.typ', verdict: 'Fehler', reason: 'falsche Variante bestellt', source: 'Test', date: '', print: 'x', refs: [] }] }; const j = await fresh(); ok(j.s2.board!.judged?.length === 1 && /1 Urteil/.test(j.said), 'nur ein Urteil eingetragen: neue Sitzung hat es: ' + j.said)
      // Am selben Pfad neu angelegt: Die Vorgaben des gelöschten Projekts gelten nicht
      s.setNetVoltage({ net, volts: 24 }); const { CREATE, FILL } = await import('../src/mcp/easyeda/scripts'), piece = (t: string) => t.trim().split('\n').map(l => l.trim()).sort((x, y) => y.length - x.length)[0]
      const told = JSON.parse(readFileSync(answers, 'utf8')) as { code: object }; set({ code: { ...told.code, [piece(CREATE)]: { id: 'neu' }, [piece(FILL)]: { folder: tmp, name: 'Muster' } } }); const t = new Map<string, (a: never) => unknown>(), s3 = new Session(); registerEasyTools(reg(t), s3)
      const made = await t.get('easyeda_project')!({ action: 'create', name: 'Muster' } as never) as { created?: string }, n = await fresh(); ok(made.created === path && !n.said && !n.s2.board!.netVolts && !n.s2.board!.judged, 'neu angelegtes Projekt am selben Pfad erbt nichts' + (n.said ? ': ' + n.said : '')); set(); s.board = { ...s.board!, judged: undefined }; s.setNetVoltage({ net })
    }
    ok((await run('easyeda_push')).r.transferred === false, 'ohne Änderung wird nichts übertragen')
    const before = s.board!; s.board = moveFootprint(before, R(before, 'R2'), { x: 2.54, y: 0 })
    ok(/noch nicht in EasyEDA/.test((await run('easyeda_check')).e) && s.board !== before, 'Prüfen überschreibt eigene Änderungen nicht')
    writeFileSync(pcb, pcbText(1200, [line('l1', 'B', 1, [540, -500, 1160, -500])])); const clash = await run('easyeda_push')
    ok(/Nichts übertragen/.test(clash.e) && /R2 liegt anders/.test(clash.e) && !calls().some(c => c.k === PUSHK), 'in EasyEDA geändert: Der Stand dort bleibt')
    writeFileSync(pcb, text); set({ write: { [PUSHK]: { [pcb]: pcbText(1100, [line('l1', 'B', 1, [540, -500, 960, -500])]) } } })
    const p = await run('easyeda_push'), sent = calls().find(c => c.k === PUSHK)
    ok(p.r.transferred === true && !!p.r.verified && sent!.args.parts.length === 1 && sent!.args.lines.length === 1, 'übertragen, zurückgelesen, gleich' + (p.e || (p.r.differs ? JSON.stringify(p.r.differs) : '')))
    set({ write: {} }); const b3 = s.board!; s.board = moveFootprint(b3, R(b3, 'R1'), { x: 5.08, y: 0 }); ok(Array.isArray((await run('easyeda_push')).r.differs), 'kommt in EasyEDA nicht an, was übertragen wurde, steht das da')
    {
      // Umriss, Flächen und Teile gehen nicht mit: vorher sagen, nicht still verwerfen
      const now = s.board!, mine: Board = { ...now, outline: now.outline.map(l => l.map(q => ({ x: q.x * 1.1, y: q.y }))) }, before2 = calls().filter(c => c.k === PUSHK).length; s.board = mine
      ok(/Umriss/.test((await run('easyeda_check')).e) && s.board === mine, 'Prüfen überschreibt auch einen eigenen Umriss nicht')
      const no = await run('easyeda_push'); ok(/Nichts übertragen.*Umriss.*discard/.test(no.e) && s.board === mine && calls().filter(c => c.k === PUSHK).length === before2, 'Übertragen nennt vorher, was EasyEDA nicht bekommt')
      s.board = moveFootprint(mine, R(mine, 'R1'), { x: 2.54, y: 0 }); const yes = await run('easyeda_push', { discard: true }); ok(yes.r.transferred === true && /Umriss/.test(JSON.stringify(yes.r.discarded)), 'mit discard wird übertragen und das Verworfene genannt'); s.board = now
    }
    {
      // Kurzschluss im übertragenen Stand: Übertragen wird trotzdem, aber die Antwort nennt ihn
      const now = s.board!, u = now.footprints[R(now, 'R1')].pads, w = 0.3; s.board = { ...now, tracks: [...now.tracks, { a: u[0].at, b: u[1].at, w, layer: 'F.Cu', net: u[0].net }] }
      const r = (await run('easyeda_push')).r as unknown as { transferred: boolean; rule_errors?: { total: number; examples: string[] }; next: string }
      ok(r.transferred && (r.rule_errors?.total ?? 0) > 0 && r.rule_errors!.examples.some(t => /R1/.test(t)) && /rule_errors/.test(r.next), `Verstöße im übertragenen Stand stehen in der Antwort: ${r.rule_errors?.examples.join(' | ')}`); s.board = now
    }
    const k2 = await run('easyeda_check', { discard: true }); ok(k2.r.round === 2 && 'fixed' in k2.r && 'still_open' in k2.r, 'zweite Runde nennt behoben, neu und offen')
    set({ code: { [CHECKK]: { erc: null, drc: null, notes: ['x'] } } }); const k3 = await run('easyeda_check'); ok(k3.r.final === false && (k3.r.not_checked as unknown as string[]).length === 3, 'nicht Geprüftes steht da und zählt nicht als fertig')
    {
      // EasyEDA meldet Verbindungen als offen, die BoardLab sieht: Eine frische Kopie entscheidet. Netz A ist auf der Musterplatine wirklich offen
      const d = (net: string) => ({ type: 'Track', rule: 'Connection Error', a: `Track (${net}): e1`, b: '', x: 70, y: -50 }), first = { erc: [], drc: [d('A'), d('B')], drcTotal: 2, notes: [] }, open = (r: object) => JSON.stringify(r).match(/Verbindung offen: Leiterbahn \((A|B)\)/g)?.sort().join() ?? ''
      const old = readFileSync(pcb); writeFileSync(pcb, pcbText(1000, [line('l1', 'B', 1, [540, -500, 960, -500])]))
      writeFileSync(log, ''); set({ kopie: { erc: [], drc: [d('A')], drcTotal: 1, notes: [] }, code: { [CHECKK]: first } }); const g = await run('easyeda_check', { limit: 60 }), copy = calls().find(c => /boardlab-pruefung-/.test(String((c.open as { path?: string } | undefined)?.path)))?.open as { path: string; headless: boolean } | undefined
      ok(/\(A\)/.test(open({ ...g.r, fixed: [] })) && !/\(B\)/.test(open({ ...g.r, fixed: [] })), 'Fehlalarm von EasyEDA fällt weg, die wirklich offene Verbindung bleibt')
      ok(!!copy && copy.headless === true && !existsSync(copy.path), 'nachgeprüft wird unsichtbar an einer Kopie, die danach weg ist')
      set({ kopie: { erc: [], drc: null, drcTotal: 0, notes: ['x'] }, code: { [CHECKK]: first } }); const h = await run('easyeda_check', { limit: 60 }); ok(/\(B\)/.test(open({ ...h.r, fixed: [] })), 'geht die Nachprüfung nicht, bleibt die Meldung stehen')
      {
        // Gekürzte Liste: Hinter 300 Fehlalarmen kann Echtes stehen. Dann gilt die Prüfung der Kopie; bleibt eine Liste gekürzt, steht es unter „nicht geprüft"
        const real = { type: 'Track', rule: 'Clearance Error', a: 'Track (B): e9', b: 'Pad (A): R1_1', is: '0.05mm', min: '0.15mm', x: 70, y: -50 }, many = Array.from({ length: 300 }, () => d('B'))
        set({ kopie: { erc: [], drc: [real], drcTotal: 1, notes: [] }, code: { [CHECKK]: { ...first, drc: many, drcTotal: 301 } } }); const t = await run('easyeda_check', { limit: 60 }); ok(/verlangt 0,15/.test(JSON.stringify(t.r)) && !/\(B\)/.test(open({ ...t.r, fixed: [] })), 'was hinter den Fehlalarmen stand, kommt zum Vorschein')
        set({ code: { [CHECKK]: { ...first, drc: [d('A')], drcTotal: 400 } } }); const u = await run('easyeda_check'); ok(u.r.final === false && /nur 1 von 400/.test(JSON.stringify(u.r.not_checked)), 'gekürzte Liste gilt als nicht geprüft')
      }
      writeFileSync(pcb, old); set()
    }
    ok(/Vieleck|points|Fläche/.test((await run('easyeda_board', { outline: {} })).e) && /mindestens eine Angabe/.test((await run('easyeda_board')).e), 'Platine: fehlende Angaben werden genannt')
    {
      // Texte: Auch nach einem Neustart weiß der Server, welche von ihm sind; sonst blieben die alten neben den neuen stehen
      const BOARDK = 'const nets = A.clear ===', T = (x: number) => ({ texts: [{ text: 'RX', x, y: 2 }] }); set({ code: { [LISTK]: { boards: [{ name: 'Board1', schematic: true, pcb: true }] }, [BOARDK]: st, [STATEK]: st } })
      ok(!(await run('easyeda_board', T(1))).e, 'Text gesetzt')
      {
        // Lagenzahl ändern: Die Sicherung gehört davor. Der nachgestellte Editor schreibt beim Ändern sofort in die Datei
        const LAYERSK = 'setTheNumberOfCopperLayers', zips = () => readdirSync(save).flatMap(d => existsSync(join(save, d, 'sicherung')) ? readdirSync(join(save, d, 'sicherung')).map(f => join(save, d, 'sicherung', f)) : []), was = readFileSync(pcb, 'utf8'), had = new Set(zips()), other = was + '\n' + row('NET', '["NET","C"]', {}), third = was + '\n' + row('NET', '["NET","D"]', {})
        writeFileSync(pcb, other); const code = { [LISTK]: { boards: [{ name: 'Board1', schematic: true, pcb: true }] }, [BOARDK]: st, [LAYERSK]: true, [STATEK]: st }; set({ code, write: { [LAYERSK]: { [pcb]: third } } })
        const l = await run('easyeda_board', { layers: 4 }), fresh = zips().filter(f => !had.has(f)), inside = fresh.length === 1 ? new TextDecoder().decode(Object.entries(unzipSync(new Uint8Array(readFileSync(fresh[0])))).find(([n]) => n.endsWith('.epcb2'))![1]) : ''
        ok(!l.e && inside === other && l.r.backup === fresh[0], 'Lagenzahl: Die Sicherung zeigt den Stand vor der Änderung' + l.e); writeFileSync(pcb, was); set({ code: { [LISTK]: code[LISTK], [BOARDK]: st, [STATEK]: st } })
      }
      const again = new Map<string, (a: never) => unknown>(); registerEasyTools(reg(again), new Session()); await again.get('easyeda_project')!({ action: 'open', path } as never); await again.get('easyeda_board')!(T(5) as never)
      const last = calls().filter(c => c.k === BOARDK).pop() as never as { args: { oldTexts: unknown[][]; texts: unknown[][] } }
      ok(last.args.oldTexts.length === 1 && near(last.args.oldTexts[0][2] as number, 39.37, 0.01) && near(last.args.texts[0][1] as number, 196.85, 0.01), 'nach einem Neustart ersetzt der neue Text den alten')
      {
        // Zwei Platinen im selben Projekt: Runden und gesetzte Texte gehören zu ihrer Platine
        const two = { [LISTK]: { boards: [{ name: 'Board1', schematic: true, pcb: true }, { name: 'Board2', schematic: true, pcb: true }] }, [BOARDK]: st, [STATEK]: st }; set({ code: two }); const texts = () => (calls().filter(c => c.k === BOARDK).pop() as never as { args: { oldTexts: unknown[] } }).args.oldTexts.length
        await run('easyeda_project', { action: 'open', path, board: 'Board2' }); await run('easyeda_board', T(7)); const second = texts()
        await run('easyeda_project', { action: 'open', path, board: 'Board1' }); await run('easyeda_board', T(9)); const first = texts(); await run('easyeda_project', { action: 'open', path, board: 'Board2' }); await run('easyeda_board', T(8)); ok(second === 0 && first === 1 && texts() === 1, 'zwei Platinen in einem Projekt teilen sich nichts')
        set({ code: { ...two, [LISTK]: { boards: [{ name: 'Board1', schematic: true, pcb: true }] } } }); await run('easyeda_project', { action: 'open', path, board: 'Board1' })
      }
      await run('easyeda_board', { keepouts: [{ x: 1, y: 1, width: 5, height: 5, layer: 'F.Cu' }, { x: 9, y: 1, width: 5, height: 5 }], holes: [{ x: 3, y: 3, diameter: 2.7 }] })
      const k = (calls().filter(c => c.k === BOARDK).pop() as never as { args: { keepouts: { layer: number; rules: number[] }[]; holes: number[][] } }).args
      ok(k.keepouts[0].layer === 1 && !k.keepouts[0].rules.includes(8) && k.keepouts[1].layer === 12 && k.keepouts[1].rules.includes(8) && near(k.holes[0][2], 106.299, 0.01), 'Sperrfläche für eine Lage oder alle, Loch in mil')
    }
    {
      // Verlegen in EasyEDA: läuft über mehrere Aufrufe, danach Vias, Lücken und Breiten; einzelne Bahnen werden vorher geprüft
      const ROUTEK = 'let job = A.job', DRAWK = 'drop(eda.pcb_PrimitiveLine', code = (o: object) => ({ [LISTK]: { boards: [{ name: 'Board1', schematic: true, pcb: true }] }, ['const nets = A.clear ===']: st, [STATEK]: st, [DRAWK]: { cut: 0, made: 1, tracks: 2, vias: 0 }, ...o }), count = (k: string) => calls().filter(c => c.k === k).length
      const mine = new Map<string, (a: never) => unknown>(), s2 = new Session(); process.env.BOARDLAB_HOME = join(tmp, 'heim2'); registerEasyTools(reg(mine), s2)
      const run = async (n: string, a: object = {}) => { try { return { r: await mine.get(n)!(a as never) as never as Record<string, never>, e: '' } } catch (x) { return { r: {} as Record<string, never>, e: (x as Error).message } } }
      set({ code: code({}) }); await run('easyeda_project', { action: 'open', path })
      set({ code: code({ [ROUTEK]: { job: 'j7', state: 'läuft', progress: 30 } }) }); const one = await run('easyeda_board', { route: { widths: { B: 0.3 }, pairs: [['A', 'B']] } })
      const start = (calls().filter(c => c.k === ROUTEK && (c.args as { start?: object }).start).pop() as never as { args: { start: { pairs: string[][]; ignore: string[] } } }).args.start
      ok(/rechnet noch \(zuerst die Paare, 30 %/.test(one.r.unfinished) && start.pairs.join() === 'A,B' && Array.isArray(start.ignore), 'dauert das Verlegen länger, steht unfinished da' + one.e)
      ok(/rechnet noch/.test((await run('easyeda_board', { texts: [] })).e), 'solange er rechnet, ändert nichts anderes die Platine')
      { const fresh = new Map<string, (a: never) => unknown>(); registerEasyTools(reg(fresh), new Session()); await fresh.get('easyeda_project')!({ action: 'open', path } as never); const on = await fresh.get('easyeda_board')!({ route: {} } as never) as { unfinished?: string }; const a = (calls().filter(c => c.k === ROUTEK).pop() as never as { args: { job?: string; start?: object } }).args; ok(!!on.unfinished && a.job === 'j7' && !a.start, 'nach einem Neustart des Servers wartet er auf denselben Auftrag, statt neu anzufangen') }
      set({ code: code({ [ROUTEK]: { job: 'j7', state: 'completed' } }) }); const seen = calls().length, two = await run('easyeda_board', { route: {} }), after = calls().slice(seen).filter(c => c.k === ROUTEK) as never as { args: { job?: string; start?: { drop: string[][]; pairs: string[][] } } }[]
      ok(two.r.routing === 'unvollständig' && after[0].args.job === 'j7' && !after[0].args.start && count(DRAWK) > 0, 'derselbe Aufruf wartet weiter und macht danach fertig' + two.e)
      ok(after.length === 4 && after[1].args.start!.drop.join() === 'A,B' && !after[1].args.start!.pairs.length && !after[2].args.start!.drop.length && String(two.r.not_as_pair) === 'A/B' && (two.r.open as unknown as number) > 0, 'was offen blieb, verlegt er noch zweimal für sich, das Paar als einzelne Bahnen; was dann fehlt, steht da')
      {
        // Alles Gemerkte überlebt einen Neustart des Servers, auch die Herkunft der Paare; Aufgelöstes wird gestrichen
        const { dirOf } = await import('../src/easyeda/stand'), files = () => readdirSync(dirOf(path)).filter(f => /^stand.*json$/.test(f)).map(f => join(dirOf(path), f)), edit = (o: object) => { for (const p of files()) writeFileSync(p, JSON.stringify({ ...JSON.parse(readFileSync(p, 'utf8')), ...o })) }
        const anew = async () => { const t = new Map<string, (a: never) => unknown>(); registerEasyTools(reg(t), new Session()); await t.get('easyeda_project')!({ action: 'open', path } as never); return async (a: object) => { try { return { r: await t.get('easyeda_board')!(a as never) as Record<string, string>, e: '' } } catch (x) { return { r: {} as Record<string, string>, e: (x as Error).message } } } }
        edit({ made: ['P_N', 'Q_R'], probe: 1, job: undefined }); let go = await anew(); set({ code: code({ [ROUTEK]: { job: 'j20', state: 'läuft', progress: 1, made: ['A_B'], gone: ['Q_R'] } }) }); await go({ route: {} })
        const own = (calls().filter(c => c.k === ROUTEK && (c.args as { start?: object }).start).pop() as never as { args: { start: { own: string[] } } }).args.start.own, now = JSON.parse(readFileSync(files()[0], 'utf8')) as { made: string[]; probe: number }
        { edit({ made: ['P_N'], job: undefined }); const g2 = await anew(); set({ code: code({ [ROUTEK]: { job: 'j20', state: 'läuft', progress: 1, made: ['P_N'], gone: ['P_N'] } }) }); await g2({ route: {} }); ok((JSON.parse(readFileSync(files()[0], 'utf8')) as { made: string[] }).made.join() === 'P_N', 'in EasyEDA gelöscht und neu angelegt: bleibt ein eigenes Paar') }
        ok(own.join() === 'P_N,Q_R' && now.made.join() === 'P_N,A_B' && now.probe === 1, 'eigene Paare bleiben nach einem Neustart bekannt, aufgelöste fallen weg')
        // Ein Schritt des Feinschliffs scheitert: einmal wiederholen, dann auslassen und nennen
        edit({ job: { id: 'j21', planes: [], pairs: [], round: 9, at: Date.now() - 5000, after: 5, widths: { B: 0.6 } } }); go = await anew(); set({ code: { ...code({}), [DRAWK]: '!kaputt' } }); const f1 = await go({ route: {} }), left = JSON.parse(readFileSync(files()[0], 'utf8')) as { job?: { after: number; tried: number } }
        ok(/kaputt/.test(f1.e) && left.job?.after === 5 && left.job.tried === 5, 'gescheiterter Schritt bleibt an der Reihe ' + f1.e); const f2 = await go({ route: {} }); ok(f2.r.routing === 'unvollständig' && /Bahnen verbreitern/.test(f2.r.not_done), 'beim zweiten Mal ausgelassen und genannt ' + f2.e); edit({ job: undefined })
      }
      set({ code: code({ [ROUTEK]: { job: 'j8', state: 'failed', error: 'kaputt' } }) }); const bad = await run('easyeda_board', { route: {} }); ok(/nicht fertig geworden \(kaputt\).*Sicherung/.test(bad.e), 'scheitert er, steht der Grund und die Sicherung da')
      {
        // Zu langsam: nach vier Minuten schnelle Stufe, nach zwanzig ist Schluss. Der Beginn steht im gemerkten Stand
        const { dirOf } = await import('../src/easyeda/stand'), old = (ms: number, more: object = {}) => { for (const f of readdirSync(dirOf(path)).filter(f => /^stand.*json$/.test(f))) { const p = join(dirOf(path), f), m = JSON.parse(readFileSync(p, 'utf8')); writeFileSync(p, JSON.stringify({ ...m, job: { id: 'j9', planes: [], pairs: [['A', 'B']], round: 1, at: Date.now() - ms, ...more } })) } }
        const fresh = async () => { const t = new Map<string, (a: never) => unknown>(); registerEasyTools(reg(t), new Session()); await t.get('easyeda_project')!({ action: 'open', path } as never); return async (n: string, a: object) => await t.get(n)!(a as never) as Record<string, string> }
        set({ code: code({ [ROUTEK]: { job: 'j9', state: 'läuft', progress: 5 } }) }); old(300_000); let go = await fresh(), from = calls().length; const r = await go('easyeda_board', { route: {} }), st9 = calls().slice(from).filter(c => c.k === ROUTEK) as never as { args: { stop?: boolean; start?: { fast?: boolean; drop: string[][] } } }[]
        ok(/schnelle Stufe/.test(r.unfinished) && st9.some(c => c.args.stop) && st9.some(c => c.args.start?.fast && c.args.start.drop.join() === 'A,B'), 'dauert die gründliche Stufe zu lange, geht es mit der schnellen weiter')
        old(1_300_000, { fast: true, pairs: [] }); go = await fresh(); from = calls().length; const x = await go('easyeda_board', { route: {} }); ok(x.routing === 'abgebrochen' && /Nach 20 Minuten abgebrochen/.test(x.stopped) && Number(x.open) > 0 && !(calls().slice(from) as never as { args?: { start?: object } }[]).some(c => c.args?.start), 'nach zwanzig Minuten ist Schluss, offene Netze stehen da')
      }
      {
        // Projekt A geprüft und als .boardlab gespeichert, dann B geöffnet: Nichts von A darf nach B wandern, und A bleibt so lange gesperrt
        const s3 = new Session(), t3 = new Map<string, (a: never) => unknown>(); registerEasyTools(reg(t3), s3); set({ code: { ...code({}), [CHECKK]: { erc: [], drc: [], drcTotal: 0, notes: [] } } })
        const other = join(tmp, 'B'), pathB = join(other, 'B.eprj3'); cpSync(dirname(path), other, { recursive: true }); renameSync(join(other, basename(path)), pathB)
        await t3.get('easyeda_project')!({ action: 'open', path } as never); await t3.get('easyeda_check')!({} as never)
        s3.board = { ...s3.board!, netVolts: { A: { min: 1, nom: 1, max: 1, source: 'nutzer' } } }; s3.file = join(tmp, 'a.boardlab')
        await t3.get('easyeda_project')!({ action: 'open', path: pathB } as never); const still = s3.easyLock!('route_all'); await t3.get('easyeda_check')!({} as never)
        ok(!!still && s3.board!.netVolts === undefined && /B\.eprj3$/.test(s3.file), 'Projektwechsel: Angaben von A bleiben bei A')
      }
      {
        // Feinschliff: gesperrtes Kupfer hält das Verlegen nicht auf; ein begonnener geht nach einem Neustart weiter, ohne den Autorouter zu fragen
        const { dirOf } = await import('../src/easyeda/stand'), job = (more: object) => { for (const f of readdirSync(dirOf(path)).filter(f => /^stand.*json$/.test(f))) { const p = join(dirOf(path), f), m = JSON.parse(readFileSync(p, 'utf8')); writeFileSync(p, JSON.stringify({ ...m, job: { id: 'j11', planes: [], pairs: [], round: 9, at: Date.now() - 5000, ...more } })) } }
        const go = async () => { const t = new Map<string, (a: never) => unknown>(); registerEasyTools(reg(t), new Session()); await t.get('easyeda_project')!({ action: 'open', path } as never); return await t.get('easyeda_board')!({ route: {} } as never) as Record<string, string> }
        set({ code: code({ [ROUTEK]: { job: 'j11', state: 'completed' }, [DRAWK]: { locked: ['A', 'B'] } }) }); job({}); const l = await go(); ok(l.routing === 'unvollständig' && /Gesperrte Leiterbahnen.*A/.test(l.locked_copper), 'gesperrte Bahnen: fertig, mit Hinweis')
        set({ code: code({ [ROUTEK]: { job: 'j11', state: 'unbekannt' } }) }); job({ after: 5 }); const from = calls().length, w = await go(); ok(w.routing === 'unvollständig' && !calls().slice(from).some(c => c.k === ROUTEK), 'der Feinschliff geht dort weiter, wo er war')
        set({ code: code({ [ROUTEK]: { job: 'j11', state: 'completed' } }) }); job({ round: 1, keep: true, held: ['A', 'B', 'GND', 'VCC'] }); const at = calls().length, k = await go(); ok(k.routing === 'unvollständig' && !calls().slice(at).some(c => Array.isArray((c.args as { clear?: unknown } | undefined)?.clear)), 'bei keep nimmt die Nacharbeit vorhandene Bahnen nicht zurück')
      }
      {
        // Halb geschriebene Datei: einmal abweisen. Bleibt sie so, ist sie beschädigt: prüfen und es dazusagen
        const pcbFile = readdirSync(join(dirname(path), 'pcb'), { recursive: true }).map(String).find(f => /\.epcb2$/.test(f))!, f = join(dirname(path), 'pcb', pcbFile), good = readFileSync(f)
        set({ code: { ...code({}), [CHECKK]: { erc: [], drc: [], drcTotal: 0, notes: [] } } }); await run('easyeda_check', { discard: true }); writeFileSync(f, good.subarray(0, good.length - 12))
        const { loadBoardFile } = await import('../src/mcp/boardFile'), { cutOff } = await import('../src/core/easyeda/wechsel'); ok(cutOff(loadBoardFile(path)), 'Testdatei gilt als abgeschnitten')
        const c1 = await run('easyeda_check', { discard: true }), c2 = await run('easyeda_check', { discard: true }), c3 = await run('easyeda_check', { discard: true }); ok(/unvollständig/.test(c1.e) && !c2.e && /beschädigt/.test(String(c2.r.not_checked)) && !c3.e, 'abgewiesen, dann geprüft mit Hinweis ' + c2.e); writeFileSync(f, good); await run('easyeda_check', { discard: true })
      }
      { const SHOWK = 'generateIndicatorMarkers'; set({ code: code({ [SHOWK]: { how: 'kreis', parts: [], tracks: 1, vias: 0 } }) }); const v = await run('easyeda_project', { action: 'show', place: 'R2' }), c = calls().filter(c => c.k === SHOWK).pop() as never as { args: { x: number; y: number } }
        ok(near(c.args.x, 1100, 0.01) && near(c.args.y, -500, 0.01) && String(v.r.shown) === 'R2', 'Stelle zeigen: in mil und in der Richtung von EasyEDA ' + v.e); ok(/R77 gibt es/.test((await run('easyeda_project', { action: 'show', place: 'R77' })).e) && /braucht place/.test((await run('easyeda_project', { action: 'show' })).e), 'unbekanntes Teil und fehlende Angabe') }
      {
        // Fenster lädt nicht fertig: Ein selbst geöffnetes weicht dem unsichtbaren, eines des Nutzers bleibt stehen
        { const list = { code: code({}), sessions: [] }, from = calls().length; set({ ...list, stuck: true }); const k = await run('easyeda_board', { texts: [] }), l = calls().slice(from).filter(c => c.open) as never as { open: { headless?: boolean } }[]
          ok(!k.e && l.length === 2 && !l[0].open.headless && !!l[1].open.headless, 'hängendes Fenster: weiter mit einem unsichtbaren ' + k.e)
          const at = calls().length; set({ ...list, stuck: 'nutzer', sessions: [{ sessionId: 'u1', status: 'alive', headless: false, origin: 'desktop', path, title: '' }] }); ok(/nicht fertig geladen/.test((await run('easyeda_board', { texts: [] })).e) && !calls().slice(at).some(c => c.open), 'ein Fenster des Nutzers wird nicht geschlossen') }
        // Nur unsichtbar offen: Zum Zeigen geht ein sichtbares Fenster auf, zum Lesen genügt das unsichtbare
        const hid = { sessionId: 'h1', status: 'alive', headless: true, origin: 'cli', path, title: '' }, opened = () => calls().filter(c => c.open).length, base = { code: code({ generateIndicatorMarkers: { how: 'kreis', parts: [], tracks: 1, vias: 0 } }) }
        set({ ...base, sessions: [hid] }); let n = opened(); await run('easyeda_project', { action: 'show', place: 'R2' }); ok(opened() === n + 1, 'nur unsichtbar offen: Zum Zeigen wird ein Fenster geöffnet')
        // Die eigene unsichtbare Sitzung geht vorher zu, beim Verlegen wird nichts geöffnet
        { const { dirOf } = await import('../src/easyeda/stand'), edit = (o: object) => { for (const f of readdirSync(dirOf(path)).filter(f => /^stand.*json$/.test(f))) { const p = join(dirOf(path), f); writeFileSync(p, JSON.stringify({ ...JSON.parse(readFileSync(p, 'utf8')), ...o })) } }, show = async (more?: object) => { const t = new Map<string, (a: never) => unknown>(); registerEasyTools(reg(t), new Session()); await t.get('easyeda_project')!({ action: 'open', path } as never); if (more) edit(more); try { await t.get('easyeda_project')!({ action: 'show', place: 'R2' } as never); return '' } catch (x) { return (x as Error).message } }
          edit({ hidden: 'h1', job: { id: 'j', planes: [], pairs: [], round: 1, at: Date.now() } }); set({ ...base, sessions: [hid] }); n = opened(); const busy = await show(); ok(/arbeitet an diesem Projekt/.test(busy) && opened() === n, 'während unsichtbar verlegt wird, geht kein zweites Fenster auf ' + busy)
          edit({ hidden: 'h1', job: undefined }); const n2 = opened(); ok(/arbeitet an diesem Projekt/.test(await show({ using: Date.now() })) && opened() === n2, 'auch während eines anderen Schritts der KI nicht')
          { const { workOf } = await import('../src/mcp/easyeda/link'), min = 60_000, t = 1e12, job = (o: object) => workOf([{ job: { at: t - 40 * min, ...o } }], t).busy; ok(!job({}) && job({ seen: t - min }) && !job({ seen: t - min, after: 3 }) && !workOf([{ using: t - 10 * min }], t).busy && workOf([{ hidden: 'a' }, null, { hidden: 'b' }], t).own.join() === 'a,b', 'liegen gebliebenes Verlegen und Feinschliff sperren nicht, jede Platine des Projekts zählt') }
          edit({ hidden: 'h1', job: undefined, using: undefined }); const from = calls().length; await show(); const l = calls().slice(from) as never as { open?: object; close?: string }[], shut = l.findIndex(c => c.close === 'h1'), up = l.findIndex(c => c.open); ok(shut >= 0 && up > shut, 'eigene unsichtbare Sitzung: erst schließen, dann das Fenster öffnen')
          edit({ hidden: undefined }); const at = calls().length; await show(); ok(!(calls().slice(at) as never as { close?: string }[]).some(c => c.close), 'eine fremde unsichtbare Sitzung bleibt offen') }
        set({ ...base, sessions: [hid, { ...hid, sessionId: 'f1', headless: false }] }); n = opened(); await run('easyeda_project', { action: 'show', place: 'R2' }); ok(opened() === n, 'das sichtbare Fenster geht vor')
      }
      ok(/Es läuft kein/.test((await run('easyeda_board', { route: { stop: true } })).r.note), 'Abbrechen ohne Auftrag')
      ok(/Netz „X"/.test((await run('easyeda_board', { route: { widths: { X: 1 } } })).e), 'unbekanntes Netz')
      const n = count(DRAWK); ok(/schräg/.test((await run('easyeda_board', { tracks: [{ net: 'A', layer: 'B.Cu', points: [[1, 1], [5, 2]] }] })).e) && count(DRAWK) === n, 'schräge Bahn: nichts geändert')
      ok(/eigenen Aufruf/.test((await run('easyeda_board', { remove: [{ net: 'B' }], route: {} })).e), 'einzelne Bahnen nicht zusammen mit dem Autorouter')
      const add = await run('easyeda_board', { tracks: [{ net: 'A', layer: 'B.Cu', points: [[5, 25], [10, 30]] }] }); ok((add.r.added as unknown as { tracks: number })?.tracks === 1 && count(DRAWK) === n + 1, 'eine Bahn in EasyEDA gezeichnet' + add.e)
    }
    process.env.BOARDLAB_EASYEDA = 'aus'; ok(/nicht gefunden/.test(await Easy.connect().then(() => '', x => (x as Error).message)), 'fehlt EasyEDA, sagt es die Meldung mit dem Weg dorthin')
  } finally { rmSync(tmp, { recursive: true, force: true }) }
  console.log(failed ? `\n${failed} Fehler` : '\nalles in Ordnung'); process.exit(failed ? 1 : 0)
}
void main()
