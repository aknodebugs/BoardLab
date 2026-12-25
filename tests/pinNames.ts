// Pinnamen aus den Quelldateien (Pad.pin) und lose Umrisslinien:  npx tsx tests/pinNames.ts
// Alle Dateien sind hier selbst gebaut. Geprüft wird: Der Name steht so am Pad, wie ihn der Verfasser nennt, nie die Nummer.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { strToU8, zipSync } from 'fflate'
import { importBoard } from '../src/core/importBoard'
import { loadBoardFile, readBoardFile } from '../src/mcp/boardFile'
import { importEagleBrd } from '../src/core/eagle/importBrd'
import { pinName } from '../src/core/eagle/brdPins'
import { importEasyedaProText } from '../src/core/easyeda/importPro'
import { importPads } from '../src/core/pads/importPads'
import { importPcad } from '../src/core/pcad/importPcad'
import { exportKicadPcb } from '../src/core/kicad/exportPcb'
import { flipFootprint, moveFootprint, placeFootprint } from '../src/core/edit/edit'
import { loadProject, saveProject } from '../src/core/edit/project'
import { emptyBoard, withPinNames } from '../src/core/schematic/toBoard'
import { overbar, pinLabel, PinTable } from '../src/core/pinNames'
import type { Board, Footprint } from '../src/core/model'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const pins = (b: Board, ref: string) => b.footprints.find(f => f.ref === ref)!.pads.map(p => `${p.num}=${p.pin ?? ''}`).join(' ')
const is = (got: string, want: string, msg: string) => ok(got === want, `${msg}${got === want ? '' : `: ${got} statt ${want}`}`)
const loose = (b: Board) => b.warnings.filter(w => /offene Linie/.test(w))

console.log('Schreibweise')
{
  is([['VIN', '1'], ['~', '1'], ['', '1'], ['3', '3'], ['Pin_3', '3'], ['P$1', 'A'], ['K', 'K'], ['A5', 'A5'], ['3V3', '1'], ['P53', '53']].map(([r, n]) => pinLabel(r, n) ?? '–').join(' '), 'VIN – – – – – K – 3V3 P53', 'gezählte Pins haben keinen Namen, Buchstaben und echte Namen bleiben')
  is([overbar('~CS'), overbar('~RST~/PA0'), overbar('~{CS}'), overbar('A~'), pinName('!RESET!/PC6'), pinName('GND@2')].join(' '), '~{CS} ~{RST}/PA0 ~{CS} A ~{RESET}/PC6 GND', 'Überstrich in einer Schreibweise, EAGLE-Zusatz „@2" gehört nicht zum Namen')
  const t = new PinTable(); t.add('1', 'PA0'); t.add('1', 'ADC0'); t.add('1', 'PA0'); t.add('2', '2')
  ok(t.get('1') === 'PA0/ADC0' && t.get('2') === undefined && t.size === 1, 'mehrere Pins an einem Pad: mit Schrägstrich, ohne Doppelte')
}

console.log('KiCad')
const kicad = (version: number, body: string, edge = '(gr_rect (start 0 0) (end 40 30) (stroke (width 0.1) (type solid)) (fill none) (layer "Edge.Cuts"))') => new TextEncoder().encode(`(kicad_pcb (version ${version}) (generator "pcbnew") (general (thickness 1.6)) (paper "A4")
  (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (44 "Edge.Cuts" user)) (net 0 "") (net 1 "VCC") (net 2 "GND") ${edge} ${body})`)
const part = (ref: string, list: [string, string | undefined][], x = 10) => `(footprint "T:${ref}" (layer "F.Cu") (at ${x} 10) (property "Reference" "${ref}" (at 0 0) (layer "F.SilkS")) (property "Value" "V" (at 0 0) (layer "F.Fab")) ${list.map(([n, f], i) => `(pad "${n}" smd rect (at ${i} 0) (size 0.6 1) (layers "F.Cu" "F.Mask" "F.Paste") (net ${1 + i % 2} "${i % 2 ? 'GND' : 'VCC'}")${f === undefined ? '' : ` (pinfunction "${f}") (pintype "passive")`})`).join(' ')})`
{
  const v9 = importBoard('a.kicad_pcb', kicad(20241229, part('U1', [['1', 'VIN'], ['4', 'IO_4'], ['5', 'IO_5'], ['6', '~{EN}'], ['7', undefined]]) + part('J1', [['1', 'Pin_1'], ['2', 'Pin_2']], 25)))
  is(pins(v9, 'U1') + ' | ' + pins(v9, 'J1'), '1=VIN 4=IO_4 5=IO_5 6=~{EN} 7= | 1= 2=', 'bis KiCad 9: Der Name steht unverändert da, „IO_4" bleibt')
  const v10 = importBoard('a.kicad_pcb', kicad(20260206, part('U1', [['1', 'VIN_1'], ['4', 'GND_4'], ['5', 'GND_5'], ['6', '6_6'], ['7', undefined]]) + part('U2', [['1', 'VIN'], ['4', 'IO_4']], 25)))
  is(pins(v10, 'U1') + ' | ' + pins(v10, 'U2'), '1=VIN 4=GND 5=GND 6= 7= | 1=VIN 4=IO_4', 'KiCad 10 hängt die Nummer an jeden Namen: ab damit – nicht bei Teilen, die noch die alten Namen tragen')
  const back = exportKicadPcb(v9), again = importBoard('b.kicad_pcb', new TextEncoder().encode(back))
  is(pins(again, 'U1'), pins(v9, 'U1'), 'KiCad-Export schreibt die Namen zurück')

  // Bearbeiten und Speichern
  const flip = flipFootprint(v9, 0), moved = moveFootprint(flip, 0, { x: 12, y: 14 })
  is(pins(moved, 'U1'), pins(v9, 'U1'), 'Drehen auf die Rückseite und Verschieben behalten die Namen')
  is(pins(placeFootprint(v9, v9.footprints[0], { x: 30, y: 20 }, 90, 'U9'), 'U9'), pins(v9, 'U1'), 'Kopie eines Bauteils behält die Namen')
  is(pins(loadProject(saveProject(v9)), 'U1'), pins(v9, 'U1'), 'Projekt speichern und öffnen')
  const old = JSON.parse(saveProject(v9).replace(/^\uFEFF/, '')), raw = JSON.stringify(old).replace('"pin":"VIN"', '"pin":7').replace('"pin":"IO_4"', '"alt":1')
  is(pins(loadProject(raw), 'U1'), '1= 4= 5=IO_5 6=~{EN} 7=', 'Projekt ohne das Feld oder mit unbrauchbarem Inhalt öffnet ohne Namen')
}

console.log('EAGLE')
{
  const pkg = '<package name="SOT"><smd name="1" x="0" y="0" dx="0.6" dy="1" layer="1"/><smd name="2" x="1" y="0" dx="0.6" dy="1" layer="1"/><smd name="3" x="2" y="0" dx="0.6" dy="1" layer="1"/><smd name="4" x="3" y="0" dx="0.6" dy="1" layer="1"/></package>'
  const wire = (x1: number, y1: number, x2: number, y2: number) => `<wire x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" width="0" layer="20"/>`, frame = wire(0, 0, 40, 0) + wire(40, 0, 40, 30) + wire(40, 30, 0, 30) + wire(0, 30, 0, 0)
  const brd = (plain = '') => `<?xml version="1.0"?><!DOCTYPE eagle SYSTEM "eagle.dtd"><eagle version="9.6.2"><drawing><layers><layer number="1" name="Top"/><layer number="16" name="Bottom"/><layer number="20" name="Dimension"/></layers><board><plain>${frame}${plain}</plain><libraries><library name="L"><packages>${pkg}</packages></library></libraries>
    <elements><element name="IC1" library="L" package="SOT" value="REG" x="10" y="10"/><element name="IC2" library="L" package="SOT" value="REG" x="20" y="10"/></elements><signals><signal name="GND"><contactref element="IC1" pad="2"/><contactref element="IC1" pad="4"/></signal></signals></board></drawing></eagle>`
  const dev = (name: string, p: string) => `<device name="${name}" package="${p}"><connects><connect gate="G$1" pin="VIN" pad="1"/><connect gate="G$1" pin="GND@1" pad="2 4"/><connect gate="G$1" pin="!EN" pad="3"/></connects></device>`
  const sch = `<eagle version="9.6.2"><drawing><schematic><libraries><library name="L"><devicesets><deviceset name="REG"><devices>${dev('', 'SOT')}${dev('X', 'ANDERE')}</devices></deviceset></devicesets></library></libraries><parts><part name="IC1" library="L" deviceset="REG" device=""/><part name="IC2" library="L" deviceset="REG" device="X"/></parts></schematic></drawing></eagle>`
  is(pins(importEagleBrd(brd(), 'T'), 'IC1'), '1= 2= 3= 4=', 'Platine allein: Namen stehen nicht darin, geraten wird nicht')
  const b = importEagleBrd(brd(), 'T', sch)
  { // derselbe Schaltplan neben der Platine: im Ordner und im Zip-Archiv
    const all = (x: Board) => x.footprints.map(f => f.ref + ' ' + f.pads.map(p => p.pin ?? '').join('/')).join(' | '), dir = mkdtempSync(join(tmpdir(), 'bl-pin-'))
    writeFileSync(join(dir, 'T.brd'), brd()); writeFileSync(join(dir, 'T.sch'), sch); writeFileSync(join(dir, 'Allein.brd'), brd())
    const f = await readBoardFile(join(dir, 'T.brd'))
    ok(all(loadBoardFile(join(dir, 'T.brd'))) === all(b) && all(importBoard(f.name, f.bytes, f)) === all(b) && /[A-Z]/.test(all(b).replace(/U\d+|X\d*/g, '')), 'die .sch gleichen Namens neben der .brd wird mitgelesen')
    ok(loadBoardFile(join(dir, 'Allein.brd')).footprints.every(x => x.pads.every(p => !p.pin)), 'ohne Schaltplan bleiben die Namen leer')
    ok(all(importBoard('a.zip', zipSync({ 'x/T.brd': strToU8(brd()), 'x/T.sch': strToU8(sch) }))) === all(b) && all(importBoard('a.zip', zipSync({ 'x/T.brd': strToU8(brd()), 'y/T.sch': strToU8(sch) }))) !== all(b), 'im Zip-Archiv auch, aber nur aus demselben Ordner')
    rmSync(dir, { recursive: true, force: true })
  }
  is(pins(b, 'IC1'), '1=VIN 2=GND 3=~{EN} 4=GND', 'mit Schaltplan: Pin an mehreren Pads, „@1" weg, Überstrich')
  ok(pins(b, 'IC2') === '1= 2= 3= 4=' && b.warnings.some(w => /andere Bauform.*IC2/.test(w)), 'anderer Stand des Schaltplans (Bauform passt nicht): keine Namen, dafür eine Meldung')
  ok(!importEagleBrd(brd(), 'T', 'kein XML').footprints[0].pads[0].pin, 'unbrauchbarer Schaltplan stört nicht')
  const h = importEagleBrd(brd('<hole x="5" y="5" drill="3.2"/>' + wire(15, 20, 25, 20)), 'T'), hole = h.footprints.find(f => /MountingHole/.test(f.lib))
  ok(hole?.lib === 'EAGLE:MountingHole' && hole.pads[0].pin === undefined, 'Befestigungsloch ohne Pinnamen')
  ok(loose(h).length === 1 && h.outline.length === 1 && !loose(b).length, 'loser Strich auf der Umrisslage wird gemeldet')
}

console.log('EasyEDA Pro')
{
  type D = Record<string, unknown>
  const row = (type: string, id: string, d: D) => `${JSON.stringify({ type, id })}||${JSON.stringify(d)}|`, doc = (docType: string, uuid: string) => `${JSON.stringify({ type: 'DOCHEAD' })}||${JSON.stringify({ docType, uuid, client: '' })}|`
  const pin = (id: string, no: string, name: string) => [row('PIN', id, { x: 0, y: 0, length: 10, rotation: 0 }), row('ATTR', id + 'n', { parentId: id, key: 'Pin Number', value: no }), row('ATTR', id + 'm', { parentId: id, key: 'Pin Name', value: name })]
  const smd = (num: string, x: number) => row('PAD', 'p' + num, { layerId: 1, num, centerX: x, centerY: 0, padAngle: 0, hole: null, defaultPad: { padType: 'RECT', width: 24, height: 40, radius: 0 } })
  const head = [[1, 'TOP'], [2, 'BOTTOM'], [11, 'OUTLINE'], [12, 'MULTI']].map(([layerId, layerType]) => row('LAYER', `["LAYER",${layerId}]`, { layerId, layerType, use: true }))
  const text = (more: string[] = []) => [
    doc('SYMBOL', 'sy'), row('META', 'META', { title: 'REG', docType: 2 }), ...pin('a', '1', 'VIN'), ...pin('b', '2', 'PA0'), ...pin('c', '2', 'ADC0'), ...pin('d', '3', '3'), ...pin('e', '4', '~SHDN'),
    doc('FOOTPRINT', 'fo'), row('META', 'META', { title: 'SOT' }), ...['1', '2', '3', '4'].map((n, i) => smd(n, i * 50)),
    doc('DEVICE', 'de'), row('META', 'META', { title: 'REG', attributes: { Symbol: 'sy', Footprint: 'fo' } }),
    doc('PCB', 'p'), ...head, row('POLY', 'rand', { layerId: 11, width: 10, path: ['R', 0, 0, 2000, 1000, 0, 0] }), ...more,
    row('COMPONENT', 'k', { layerId: 1, x: 400, y: -400, angle: 0 }), row('ATTR', 'k1', { parentId: 'k', key: 'Device', value: 'de' }), row('ATTR', 'k2', { parentId: 'k', key: 'Designator', value: 'U1' })
  ].join('\n')
  const b = importEasyedaProText(text(), 'T')
  is(pins(b, 'U1'), '1=VIN 2=PA0/ADC0 3= 4=~{SHDN}', 'Namen aus dem Symbol des Bauteils, zwei Pins an einem Pad')
  const l = importEasyedaProText(text([row('LINE', 'strich', { layerId: 11, width: 10, startX: 500, startY: -300, endX: 900, endY: -300 })]), 'T')
  ok(loose(l).length === 1 && !loose(b).length, 'loser Strich auf der Umrisslage wird gemeldet' + (loose(l).length === 1 ? '' : ': ' + l.warnings.join(' / ')))
}

console.log('PADS')
{
  const asc = (edge = '') => `!PADS-POWERPCB-V9.5-METRIC! DESIGN DATABASE ASCII FILE 1.0
*PCB*        GENERAL PARAMETERS OF THE PCB DESIGN

UNITS             1
MAXIMUMLAYER      2

*PARTDECAL*  ITEMS

SOT M 0 0 4 0 1 0 0
T0 0 0 0 1
T1 0 1 0 2
T2 0 2 0 3
T3 0 3 0 4
PAD 0 1 N 0
-2 0.6 RF 0 1 0 0

*PARTTYPE*   ITEMS

REG SOT ANA 1 1 0 0 Y
G 1 3
1.0.S.3.3V 2.0.L. 3.0.L.3
SIGPIN 4 GND

*PART*       ITEMS

U1 REG 10 10 0 U N 0 0 0 0
*LINES*      LINES ITEMS

RAND BOARD 0 0 1 0
CLOSED 5 0.1 0 0
0 0
40 0
40 30
0 30
0 0
${edge}
*END*        OF ASCII OUTPUT FILE
`
  const b = importPads(asc(), 'T')
  is(pins(b, 'U1'), '1=3.3V 2= 3= 4=GND', 'Namen der Gatterpins (auch mit Punkt) und feste Pins (SIGPIN); leere und gezählte fehlen')
}

console.log('P-CAD')
{
  const pt = (x: number, y: number) => `(pt ${x} ${y})`, line = (a: [number, number], b: [number, number]) => `(line ${pt(...a)} ${pt(...b)} (width 0.1))`
  const src = (more = '') => `ACCEL_ASCII "T.pcb"
(asciiHeader (asciiVersion 3 0) (fileUnits mm))
(library "L"
  (padStyleDef "P" (holeDiam 0) (StartRange 1) (EndRange 2) (padShape (layerNumRef 1) (padShapeType Rect) (shapeWidth 0.6) (shapeHeight 1)) (padShape (layerType NonSignal) (padShapeType Ellipse) (shapeWidth 0) (shapeHeight 0)))
  (patternDefExtended "SOT_1" (originalName "SOT") (patternGraphicsNameDef "Primary") (patternGraphicsDef (patternGraphicsNameDef "Primary") (multiLayer (pad (padNum 1) (padStyleRef "P") ${pt(0, 0)}) (pad (padNum 2) (padStyleRef "P") ${pt(1, 0)}) (pad (padNum 3) (padStyleRef "P") ${pt(2, 0)}))))
  (compDef "REG_1" (originalName "REG") (compHeader (numPins 3) (refDesPrefix "U"))
    (compPin "1" (pinName "AVdd") (partNum 1)) (compPin "2" (pinName "2") (partNum 1)) (compPin "3" (pinName "~RST~/IO") (partNum 1))
    (attachedPattern (patternNum 1) (patternName "SOT") (numPads 3) (padPinMap (padNum 1) (compPinRef "1") (padNum 2) (compPinRef "2") (padNum 3) (compPinRef "3")))))
(netlist "N" (compInst "U1" (compRef "REG_1") (originalName "REG")))
(pcbDesign "T" (pcbDesignHeader (workspaceSize 100 100))
  (layerDef "Top" (layerNum 1) (layerType Signal)) (layerDef "Bottom" (layerNum 2) (layerType Signal)) (layerDef "Board" (layerNum 3) (layerType NonSignal))
  (multiLayer (pattern (patternRef "SOT_1") (refDesRef "U1") ${pt(10, 10)} (patternGraphicsNameRef "Primary")))
  (layerContents (layerNumRef 3) ${line([0, 0], [40, 0])} ${line([40, 0], [40, 30])} ${line([40, 30], [0, 30])} ${line([0, 30], [0, 0])} ${more}))`
  const b = importPcad(src(), 'T'), l = importPcad(src(line([10, 20], [20, 20])), 'T')
  is(pins(b, 'U1'), '1=AVdd 2= 3=~{RST}/IO', 'Namen aus compPin')
  ok(loose(l).length === 1 && !loose(b).length, 'loser Strich auf der Umrisslage wird gemeldet')
}

console.log('Schaltplan → Platine')
{
  const src = importBoard('a.kicad_pcb', kicad(20241229, part('U1', [['1', undefined], ['2', undefined], ['3', undefined]]))).footprints[0]
  const pin = (num: string, name: string, unit = 0) => ({ num, name, type: 'passive', at: { x: 0, y: 0 }, rot: 0, len: 1, unit, hidden: false })
  const def = { name: 'X', extends: '', props: {}, pins: [pin('1', 'IN'), pin('2', '~', 1), pin('3', '~{OUT}', 2)], shapes: [], units: 2 }
  const sym = (unit: number) => ({ ref: 'U1', value: 'X', def: 'x', unit, at: { x: 0, y: 0 }, rot: 0, mirror: false })
  const s = { defs: { x: def }, symbols: [sym(1), sym(2)], wires: [], labels: [] } as unknown as NonNullable<Board['schematic']>
  const keep: Footprint = { ...src, pads: src.pads.map(p => p.num === '2' ? { ...p, pin: 'ALT' } : p) }, b = placeFootprint(emptyBoard('t'), keep, { x: 5, y: 5 }, 0, 'U1')
  const w = withPinNames(b, s)
  is(pins(w, 'U1'), '1=IN 2=ALT 3=~{OUT}', 'Namen aus allen Teilen des Symbols; ohne Namen im Symbol bleibt der aus der Datei')
  ok(withPinNames(w, s) === w && withPinNames(b, undefined) === b, 'nichts zu ändern: dieselbe Platine')
}

console.log('Lose Umrisslinien in KiCad')
{
  const strich = '(gr_line (start 10 20) (end 20 20) (stroke (width 0.1) (type solid)) (layer "Edge.Cuts"))', rect = '(gr_rect (start 0 0) (end 40 30) (stroke (width 0.1) (type solid)) (fill none) (layer "Edge.Cuts"))'
  const b = importBoard('a.kicad_pcb', kicad(20241229, '', rect + strich)), c = importBoard('a.kicad_pcb', kicad(20241229, '', rect))
  ok(loose(b).length === 1 && /1 offene Linie/.test(loose(b)[0]) && !loose(c).length, 'ein Strich neben der geschlossenen Kontur wird gemeldet, ohne ihn bleibt es still')
}
if (failed) { console.log(`${failed} Fehler`); process.exit(1) }
console.log('Pinnamen: alles in Ordnung')
