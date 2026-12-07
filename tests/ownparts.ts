// Eigene Bauteile und LCSC-Symbole prüfen:  npx tsx tests/ownparts.ts
import { existsSync, readFileSync } from 'node:fs'
import { boxSymbol, dipSides, easyedaSymbol, parsePinList, type SymSpec } from '../src/core/library/symgen'
import { defaultFpSpec, fpSpecIssues, genFootprint, specPads } from '../src/core/library/fpgen'
import { addSymbol, buildNetlist, emptySchematic, pinEnd, symbolPins, addWires } from '../src/core/schematic/schematic'
import { emptyBoard, syncToBoard } from '../src/core/schematic/toBoard'
import { runDrc } from '../src/core/drc'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const near = (a: number, b: number, e = 1e-6) => Math.abs(a - b) < e
const onGrid = (v: number, g = 1.27) => near(Math.round(v / g) * g, v, 1e-3)

console.log('Pin-Liste und Kastensymbol')
const list = parsePinList('1 VIN\n2\tGND pwr\n3, EN, in\n4 FB\n5;SW;out\n\n6 BST')
ok(list.length === 6 && list[0].type === 'power_in' && list[2].type === 'input' && list[4].type === 'output' && list[3].type === 'passive', 'Pin-Liste gelesen, Typen erkannt oder geraten')
const spec: SymSpec = { name: 'MP1584', prefix: 'U', footprint: 'Eigene:SOIC8', descr: 'Abwärtswandler', datasheet: '', pins: dipSides(list) }
const sym = boxSymbol(spec)
ok(sym.pins.length === 6 && sym.pins.every(p => onGrid(p.at.x) && onGrid(p.at.y)), 'alle Pins liegen im 1,27-mm-Raster')
const body = sym.shapes[0] as { a: { x: number; y: number }; b: { x: number; y: number } }
ok(sym.pins.every(p => { const e = pinEnd(p); return near(e.x, body.a.x) || near(e.x, body.b.x) || near(e.y, body.a.y) || near(e.y, body.b.y) }), 'jeder Pin endet an der Kastenkante')
ok(sym.pins[0].at.x < 0 && sym.pins[5].at.x > 0 && near(sym.pins[0].at.y, sym.pins[3].at.y) && sym.pins.find(p => p.num === '4')!.at.y < sym.pins.find(p => p.num === '6')!.at.y, 'Anordnung wie am Gehäuse: 1 oben links, höchste Nummer oben rechts')
ok(new Set(sym.pins.map(p => p.at.x + ':' + p.at.y)).size === 6, 'keine zwei Pins am selben Punkt')
const quad = boxSymbol({ ...spec, pins: [...dipSides(list), { num: '7', name: 'VCC', type: 'power_in', side: 'T' }, { num: '8', name: 'PGND', type: 'power_in', side: 'B' }] })
ok(quad.pins.find(p => p.num === '7')!.rot === 270 && quad.pins.find(p => p.num === '8')!.rot === 90 && quad.pins.every(p => onGrid(p.at.x) && onGrid(p.at.y)), 'Pins oben und unten zeigen zum Kasten')
ok(sym.props.Reference === 'U' && sym.props.Footprint === 'Eigene:SOIC8' && sym.props.Value === 'MP1584', 'Bezeichner, Wert und Footprint stehen im Symbol')

console.log('Footprints aus Maßen')
const chip = genFootprint({ ...defaultFpSpec('chip'), name: 'R0805' })
ok(chip.pads.length === 2 && near(chip.pads[1].at.x - chip.pads[0].at.x, 1.9) && chip.pads.every(p => p.type === 'smd' && p.layers.includes('F.Paste')), 'zweipolig: zwei SMD-Pads im Abstand')
const soic = genFootprint({ ...defaultFpSpec('dual'), name: 'SOIC8' })
const pad = (n: string) => soic.pads.find(p => p.num === n)!
ok(soic.pads.length === 8 && pad('1').at.x < 0 && pad('1').at.y < 0 && pad('4').at.y > 0 && pad('5').at.x > 0 && pad('5').at.y > 0 && pad('8').at.y < 0, 'zweireihig: Nummern laufen links herunter und rechts herauf')
ok(near(pad('2').at.y - pad('1').at.y, 1.27) && near(pad('8').at.x - pad('1').at.x, 5.4), 'Raster und Reihenabstand stimmen')
const qfn = genFootprint({ ...defaultFpSpec('quad'), name: 'QFN32' })
ok(qfn.pads.length === 33 && qfn.pads[32].num === '33' && near(qfn.pads[32].size.x, 3.4) && qfn.pads[8].at.y > 0 && qfn.pads[16].at.x > 0 && qfn.pads[24].at.y < 0, 'vierseitig: 4 × 8 Pads gegen den Uhrzeigersinn und Mittelpad')
ok(near(qfn.pads[0].size.x, 0.8) && near(qfn.pads[8].size.y, 0.8), 'Pads oben und unten stehen hochkant')
const hdr = genFootprint({ ...defaultFpSpec('header'), name: 'Stift2x3', n: 6, rows: 2 })
ok(hdr.pads.length === 6 && hdr.tht && hdr.pads.every(p => p.type === 'thru' && p.drill?.d === 1 && p.layers.includes('B.Cu')) && hdr.pads[0].shape === 'rect' && hdr.pads[1].shape === 'circle', 'Stiftleiste: Durchsteckpads, Pad 1 eckig')
ok(near(hdr.pads[0].at.x + hdr.pads[5].at.x, 0) && near(hdr.pads[0].at.y + hdr.pads[5].at.y, 0), 'Stiftleiste liegt mittig im Ursprung')
for (const f of [chip, soic, qfn, hdr]) {
  const silk = f.graphics.filter(g => g.layer === 'F.SilkS' && g.shape.t === 'line')
  const hits = silk.filter(g => g.shape.t === 'line' && f.pads.some(p => { const s = g.shape as { a: { x: number; y: number }; b: { x: number; y: number } }; return Math.max(s.a.x, s.b.x) > p.at.x - p.size.x / 2 - 0.15 && Math.min(s.a.x, s.b.x) < p.at.x + p.size.x / 2 + 0.15 && Math.max(s.a.y, s.b.y) > p.at.y - p.size.y / 2 - 0.15 && Math.min(s.a.y, s.b.y) < p.at.y + p.size.y / 2 + 0.15 }))
  ok(hits.length === 0 && f.graphics.some(g => g.layer === 'F.Fab') && f.graphics.some(g => g.layer === 'F.CrtYd'), `${f.value}: Bestückungsdruck hält Abstand zu den Pads (${silk.length} Striche), Körper und Platzbedarf vorhanden`)
}
ok(fpSpecIssues({ ...defaultFpSpec('dual'), name: 'x' }).length === 0, 'Vorgabe ist in Ordnung')
ok(fpSpecIssues({ ...defaultFpSpec('dual'), name: '', pitch: 0.4 }).length === 2, 'fehlender Name und überlappende Pads werden gemeldet')
ok(fpSpecIssues({ ...defaultFpSpec('header'), name: 'x', drill: 1.7 }).some(t => /Restring/.test(t)), 'Bohrung ohne Restring wird gemeldet')
const free = { ...defaultFpSpec('free'), name: 'Frei', pads: specPads({ ...defaultFpSpec('dual'), name: 's' }).slice(0, 3) }
ok(genFootprint(free).pads.length === 3, 'freie Pad-Tabelle wird übernommen')

console.log('Vom eigenen Symbol zur Platine')
{
  let s = addSymbol(emptySchematic(), 'Eigene:MP1584', sym, { x: 50.8, y: 50.8 }, { footprint: 'Eigene:SOIC8' })
  const pp = symbolPins(s, s.symbols[0])
  s = addWires(s, [pp[0].at, { x: pp[0].at.x - 5.08, y: pp[0].at.y }])
  const nl = buildNetlist(s)
  const r = syncToBoard(emptyBoard('t'), nl, new Map([['Eigene:SOIC8', soic]]))
  ok(r.placed.length === 1 && r.board.footprints[0].pads.length === 8 && r.missing.length === 0, 'eigenes Symbol mit eigenem Footprint landet auf der Platine')
  const d = runDrc(r.board)
  ok(!d.violations.some(v => v.kind === 'silk' || v.kind === 'mask' && v.severity === 'error'), 'der erzeugte Footprint verletzt weder Druck- noch Lötstoppregeln')
}

console.log('EasyEDA-Symbol (LCSC)')
const FIX = { title: 'TEST', dataStr: { head: { x: 400, y: 300, c_para: { pre: 'U?', name: 'AMS1117-3.3', package: 'SOT-223', Manufacturer: 'AMS', 'Manufacturer Part': 'AMS1117-3.3' } }, shape: [
  'R~380~280~2~2~40~40~#880000~1~0~none~gge1~0~',
  'P~show~4~1~370~290~180~gge2~0^^370~290^^M 370 290 h 10~#880000^^1~383~294~0~GND~start~~~#0000FF^^1~379~289~0~1~end~~~#0000FF^^0~377~290^^0~M 380 293 L 383 290 L 380 287',
  'P~show~2~2~430~290~0~gge3~0^^430~290^^M 430 290 h -10~#880000^^1~417~294~0~VOUT~end~~~#0000FF^^1~421~289~0~2~start~~~#0000FF^^0~423~290^^0~M 420 287 L 417 290 L 420 293',
  'P~show~1~3~400~330~90~gge4~0^^400~330^^M 400 330 v -10~#880000^^1~400~317~270~VIN~start~~~#0000FF^^1~399~321~270~3~end~~~#0000FF^^0~400~323^^0~M 397 320 L 400 317 L 403 320',
  'PL~385 285 395 295~#880000~1~0~none~gge5~0', 'E~400~300~3~3~#880000~1~0~none~gge6~0', 'T~L~390~275~0~#0000FF~~~~~~comment~X~1~start~gge7~0~' ] } }
const es = easyedaSymbol(FIX, 'C6186')!
ok(es.pins.length === 3 && es.name === 'AMS1117-3.3' && es.props.Reference === 'U' && es.props.Footprint === 'LCSC:C6186' && es.props.LCSC === 'C6186', 'Symbol mit Pins, Bezeichner und LCSC-Nummer')
const g = es.pins.find(p => p.num === '1')!, o = es.pins.find(p => p.num === '2')!, i = es.pins.find(p => p.num === '3')!
ok(g.rot === 0 && g.at.x < 0 && o.rot === 180 && o.at.x > 0 && i.rot === 90 && i.at.y < 0, 'Pins links, rechts und unten zeigen zum Körper (y nach oben umgerechnet)')
ok(g.name === 'GND' && g.type === 'power_in' && o.type === 'output' && i.type === 'input' && near(g.len, 2.54), 'Namen, Typen und Pinlänge übernommen')
ok(es.pins.every(p => onGrid(p.at.x) && onGrid(p.at.y)) && near(pinEnd(g).x, -5.08) && near(pinEnd(i).y, -5.08), 'Pins im Raster, Enden am Kasten')
ok(es.shapes.filter(s => s.t === 'rect').length === 1 && es.shapes.some(s => s.t === 'poly') && es.shapes.some(s => s.t === 'circle'), 'Körper, Linie und Kreis übernommen, Text ausgelassen')
ok(easyedaSymbol({ dataStr: { head: {}, shape: [] } }) === null, 'ohne Pins kein Symbol')
for (const code of ['C165948', 'C6186']) {
  const file = `../BoardLab-Bibliothek/online/parts/${code}.json`
  if (!existsSync(file)) continue
  const e = easyedaSymbol((JSON.parse(readFileSync(file, 'utf8')) as { easyeda: unknown }).easyeda, code)
  console.log(`  ${code}: ${e?.name} – ${e?.pins.length} Pins, ${e?.shapes.length} Formen`)
  ok(!!e && e.pins.length > 2 && e.pins.every(p => onGrid(p.at.x) && onGrid(p.at.y)) && new Set(e.pins.map(p => p.at.x + ':' + p.at.y)).size === e.pins.length, `${code}: echtes Symbol gelesen, Pins im Raster und an verschiedenen Punkten`)
}
console.log(failed ? `\n${failed} FEHLER` : '\nalle Prüfungen bestanden')
process.exit(failed ? 1 : 0)
