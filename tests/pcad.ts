// P-CAD-ASCII-Import prüfen:  npx tsx tests/pcad.ts
// Die Platine ist hier selbst gebaut und wird in mil und in mm geschrieben; beide Male müssen dieselben Maße herauskommen.
// Angaben im Bauplan: mm, y nach oben, Winkel gegen den Uhrzeigersinn.
import { importPcad, isPcadAscii, isPcadBinary } from '../src/core/pcad/importPcad'
import { importBoard } from '../src/core/importBoard'
import { checkLayout } from '../src/core/edit/copper'
import { runDrc } from '../src/core/drc'
import { loadProject, saveProject } from '../src/core/edit/project'
import { distToLoop, padOutline, pointInPoly, polyArea, rotate } from '../src/core/geom'
import type { Board, Pad, Vec2 } from '../src/core/model'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const near = (a: number | undefined, b: number, e = 2e-3) => a !== undefined && Math.abs(a - b) < e
const at = (p: Vec2 | undefined, x: number, y: number, e = 2e-3) => !!p && near(p.x, x, e) && near(p.y, y, e)
const fails = (fn: () => unknown): string => { try { fn(); return '' } catch (e) { return (e as Error).message } }
const fp = (b: Board, ref: string) => b.footprints.find(f => f.ref === ref)!
const pad = (b: Board, ref: string, no: string, type?: Pad['type']) => fp(b, ref)?.pads.find(p => p.num === no && (!type || p.type === type))
const area = (z: { polys: Vec2[][]; holes?: Vec2[][][] }) => z.polys.reduce((s, p) => s + Math.abs(polyArea(p)), 0) - (z.holes ?? []).flat().reduce((s, p) => s + Math.abs(polyArea(p)), 0)
const says = (b: Board, re: RegExp) => b.warnings.some(w => re.test(w))

type Pt = [number, number]
const box = (x0: number, y0: number, x1: number, y1: number): Pt[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]

/** 50 × 30 mm, vier Lagen (oben, Versorgung, innen, unten); k: Einheiten je mm */
function source(unit: 'mil' | 'mm' = 'mm', o: { upper?: boolean; stack?: boolean } = {}): string {
  const k = unit === 'mm' ? 1 : 1 / 0.0254, n = (v: number) => String(+(v * k).toFixed(5)), P = ([x, y]: Pt) => `(pt ${n(x)} ${n(y)})`, poly = (l: Pt[], more = '') => `(pcbPoly ${l.map(P).join(' ')} ${more})`
  const shape = (kind: 'pad' | 'via', on: string, type: string, w = 0, h = w, more = '') => `(${kind}Shape (${/^\d/.test(on) ? 'layerNumRef' : 'layerType'} ${on}) (${kind}ShapeType ${type}) ${/^Thrm/.test(type) ? '' : `(shapeWidth ${n(w)}) (shapeHeight ${n(h)})`} ${more})`
  const none = (kind: 'pad' | 'via') => shape(kind, 'NonSignal', 'Ellipse', 0)
  const thermal = (kind: 'pad' | 'via', out: number, inn: number, spoke: number) => shape(kind, 'Plane', 'Thrm4_45', 0, 0, `(outsideDiam ${n(out)}) (insideDiam ${n(inn)}) (spokeWidth ${n(spoke)})`)
  const style = (kind: 'pad' | 'via', name: string, hole: number, shapes: string[], more = '', range = [1, 2]) => `(${kind}StyleDef "${name}" (holeDiam ${n(hole)}) (StartRange ${range[0]}) (EndRange ${range[1]}) ${more} ${shapes.join(' ')} ${none(kind)})`
  const smd = (name: string, type: string, w: number, h: number, more = '', extra: string[] = []) => style('pad', name, 0, [shape('pad', '1', type, w, h), shape('pad', '2', type, 0), shape('pad', 'Signal', type, 0), shape('pad', 'Plane', 'Thrm4_45'), ...extra], '(isHolePlated False) ' + more)
  const line = (a: Pt, b: Pt, w: number, more = '') => `(line ${P(a)} ${P(b)} (width ${n(w)}) ${more})`, net = (s: string) => `(netNameRef "${s}")`
  const pattern = (name: string, multi: string[], layers: [number, string[]][]) => `(patternDefExtended "${name}_1" (originalName "${name}") (patternGraphicsNameRef "Primary") (patternGraphicsDef (patternGraphicsNameDef "Primary") (multiLayer ${multi.join('\n')}) ${layers.map(([no, l]) => `(layerContents (layerNumRef ${no}) ${l.join('\n')})`).join('\n')}))`
  const pin = (no: number, st: string, x: number, y: number, more = '') => `(pad (padNum ${no}) (padStyleRef "${st}") ${P([x, y])} ${more})`
  const place = (pat: string, ref: string, x: number, y: number, rot: number, flip: boolean, attrs = '') => `(pattern (patternRef "${pat}_1") (refDesRef "${ref}") ${P([x, y])} ${rot ? `(rotation ${rot.toFixed(1)})` : ''} ${flip ? '(isFlipped True)' : ''} (patternGraphicsNameRef "Primary") (patternGraphicsRef (patternGraphicsNameRef "Primary") ${attrs}))`
  const label = (name: string, v: string, x: number, y: number, more = '') => `(attr "${name}" "${v}" ${P([x, y])} ${more} (justify Center) (textStyleRef "T"))`
  const comp = (name: string, pat: string, pins: [number, string][], attrs = '') => `(compDef "${name}_1" (originalName "${name}") (compHeader (sourceLibrary "X.LIB") (numPins ${pins.length})) (attachedPattern (patternNum 1) (patternName "${pat}") (numPads ${pins.length}) (padPinMap ${pins.map(([a, b]) => `(padNum ${a}) (compPinRef "${b}")`).join(' ')})) ${attrs})`
  const inst = (ref: string, c: string, v: string, attrs = '') => `(compInst "${ref}" (compRef "${c}_1") (originalName "${c}") ${v ? `(compValue "${v}")` : ''} ${attrs})`
  const gaps = (a: number, b: number) => `(attr "PadToLineClearance" "${a}mm" (textStyleRef "T")) (attr "LineToLineClearance" "${b}mm" (textStyleRef "T"))`
  const layer = (name: string, no: number, type: string, more = '') => `(layerDef "${name}" (layerNum ${no}) (layerType ${type}) ${more} (fieldSetRef "(Default)"))`
  const rand = box(0, 0, 50, 30), edges = rand.map((p, i): [Pt, Pt] => [p, rand[(i + 1) % 4]])
  const text = [
    'ACCEL_ASCII "C:\\\\Platinen\\\\muster.pcb"', `(asciiHeader (asciiVersion 3 0) (program "P-CAD 2006 PCB" "19.02") (fileUnits ${unit === 'mil' ? 'Mil' : 'mm'}))`,
    '(library "Library_1"',
    smd('RECHTECK', 'Rect', 0.9, 0.8), smd('RUND', 'RndRect', 1.2, 0.8), smd('OFFEN', 'Rect', 1, 0.6, '(useGlobalSwell False) (localSwell ' + n(0.2) + ')'), smd('ZU', 'Rect', 1, 1, '', [shape('pad', '4', 'NoConnect', 0), shape('pad', '8', 'Rect', 0.8)]),
    `(padStyleDef "VIELECK" (holeDiam 0.0) (isHolePlated False) (StartRange 1) (EndRange 2) (padShape (layerNumRef 1) (padShapeType Polygon) (outline ${([[-1, -0.5], [1, -0.5], [1, 0.5]] as Pt[]).map(P).join(' ')})) ${none('pad')})`,
    style('pad', 'STIFT', 1, [shape('pad', '1', 'Oval', 2.4, 1.6), shape('pad', '2', 'Oval', 2.4, 1.6), shape('pad', 'Signal', 'Ellipse', 1.6), thermal('pad', 2.2, 1.6, 0.4)]),
    style('pad', 'LOCH', 3.2, [shape('pad', '1', 'MtHole', 5), shape('pad', '2', 'MtHole', 5), shape('pad', 'Signal', 'MtHole', 5), shape('pad', 'Plane', 'NoConnect')], '(isHolePlated False)'),
    style('via', 'V', 0.3, [shape('via', '1', 'Ellipse', 0.6), shape('via', '2', 'Ellipse', 0.6), shape('via', 'Signal', 'Ellipse', 0.6), thermal('via', 1, 0.6, 0.2)]),
    style('via', 'VZU', 0.3, [shape('via', '1', 'Ellipse', 0.7), shape('via', '2', 'Ellipse', 0.7), shape('via', 'Signal', 'Ellipse', 0.6), thermal('via', 1, 0.6, 0.2), shape('via', '4', 'NoConnect'), shape('via', '5', 'NoConnect')]),
    style('via', 'SACK', 0.15, [shape('via', '1', 'Ellipse', 0.35), shape('via', 'Signal', 'Ellipse', 0.35)], '', [1, 21]),
    `(textStyleDef "T" (font (fontType Stroke) (fontFace "QUALITY") (fontHeight ${n(2)}) (strokeWidth ${n(0.2)})) (textStyleAllowTType False) (textStyleDisplayTType False))`,
    `(textStyleDef "TT" (font (fontType Stroke) (fontHeight ${n(2)}) (strokeWidth ${n(0.2)})) (font (fontType TrueType) (fontFace "Arial") (fontHeight ${n(3)}) (strokeWidth ${n(0.1)}) (fontWeight 700)) (textStyleAllowTType True) (textStyleDisplayTType True))`,
    pattern('CHIP', [pin(1, 'RECHTECK', -1, 0), pin(2, 'RECHTECK', 1, 0.5, '(rotation 90.0)'), `(pickpoint ${P([0, 0])})`], [
      [6, [line([-1.6, -0.8], [1.6, -0.8], 0.15), `(triplePointArc ${P([0, 0])} ${P([0.5, 0])} ${P([0, 0.5])} (width ${n(0.1)}))`, `(attr "RefDes" "" ${P([0, 1.5])} (isVisible True) (justify Center) (textStyleRef "T"))`, `(attr "Value" "" ${P([0, -1.5])} (textStyleRef "T"))`]],
      [1, [`(polyKeepOut ${poly(box(-0.2, -0.3, 0.2, 0.3))})`, `(polyCutOut ${poly(box(-0.3, -0.4, 0.3, 0.4))})`]], [10, [line([-1, 0], [1, 0], 0.1)]]
    ]),
    pattern('LEISTE', [pin(1, 'STIFT', 0, 0), pin(2, 'STIFT', 5, 0, '(defaultPinDes "2")'), pin(3, 'LOCH', 10, 0)], []), pattern('SONDER', [pin(1, 'RUND', 0, 0), pin(2, 'OFFEN', 3, 0), pin(3, 'ZU', 6, 0), pin(4, 'VIELECK', 9, 0, '(rotation 90.0)')], []),
    comp('WID', 'CHIP', [[1, 'A'], [2, 'B']], '(attr "Description" "Widerstand" (textStyleRef "T"))'), comp('BU', 'LEISTE', [[1, '1'], [2, '2'], [3, '3']], '(attr "ComponentHeight" "8.5mm")'), ')',
    '(netlist "Netlist_1" (globalAttrs (attr "BoardEdgeClearance" "0.4mm"))',
    inst('R1', 'WID', '10k', '(attr "Manufacturer" "Muster") (attr "Part Number" "MR-10K") (attr "LCSC" "C25804")'), inst('R2', 'WID', '1k'), inst('R3', 'WID', '1k', '(attr "Bestückung" "DNP")'), inst('J1', 'BU', ''),
    '(net "VCC" (node "R1" "A") (node "J1" "1") (node "R2" "B") (attr "Width" "0.5mm"))', '(net "GND" (node "R1" "B") (node "J1" "2") (node "R2" "A") (node "R3" "A"))', '(net "EINZEL" (node "R3" "B"))', ')',
    '(pcbDesign "PcbDesign_1"', `(pcbDesignHeader (solderSwell ${n(0.05)}) (pasteSwell ${n(-0.03)}) (planeSwell ${n(0.3)}))`,
    layer('Bestückung', 6, 'NonSignal'), layer('Oben', 1, 'Signal', gaps(0.2, 0.15)), layer('Masse', 20, 'Plane', net('GND')), layer('Innen', 21, 'Signal', gaps(0.25, 0.2)), layer('Unten', 2, 'Signal', gaps(0.2, 0.15)), layer('Rand', 3, 'NonSignal'), layer('Notiz', 12, 'NonSignal'),
    '(multiLayer',
    place('CHIP', 'R1', 10, 10, 0, false, label('RefDes', 'R1', 0.5, 2, '(isVisible True)')), place('CHIP', 'R2', 20, 10, 90, false).replace(/\)$/, ' (isFixed True))'), place('CHIP', 'R3', 10, 20, 90, true, label('RefDes', 'R3', 2, 1, '(rotation 90.0) (isFlipped True) (isVisible True)')), place('LEISTE', 'J1', 30, 5, 0, false), place('SONDER', 'X1', 30, 20, 0, false), place('CHIP', 'R4', 24, 22, 30, true),
    `(via (viaStyleRef "V") ${P([15, 10.5])} ${net('GND')})`, `(via (viaStyleRef "VZU") ${P([20, 15])} ${net('VCC')})`, `(via (viaStyleRef "SACK") ${P([24, 15])} ${net('VCC')})`, `(pad (padNum 1) (padStyleRef "STIFT") ${P([45, 25])} ${net('GND')})`, `(fromTo ${net('VCC')} ${P([1, 1])} ${P([2, 2])})`,
    ')',
    '(layerContents (layerNumRef 1)', line([11, 10.5], [15, 10.5], 0.3, net('GND')), line([9, 10], [9, 5], 0.4, net('VCC')), line([9, 5], [30, 5], 0.4, net('VCC')), line([19.5, 11], [20, 15], 0.4, net('VCC')), line([20, 15], [24, 15], 0.4, net('VCC') + ' (isFixed True)'),
    // Bogen um (41, 10): von rechts gegen den Uhrzeigersinn nach oben
    `(arc ${P([41, 10])} (radius ${n(2)}) (startAngle 0.0) (sweepAngle 90.0) (width ${n(0.3)}) ${net('EINZEL')})`, `(text ${P([2, 26])} "Oben\\r\\nZeile 2" (textStyleRef "T"))`, ')',
    '(layerContents (layerNumRef 2)',
    `(copperPour95 (pourType SolidPour) ${net('GND')} (width ${n(0.2)}) (pourSpacing ${n(1)}) (pourBackoff ${n(0.25)}) (useDesignRules False) (thermalType Therm45) (thermalWidth ${n(0.4)}) (thermalSpokes 4) (islandRemoval unconnected) ${poly(box(1, 1, 28, 9), net('GND'))} (island (islandOutline ${box(1.1, 1.1, 27.9, 8.9).map(P).join(' ')}) (cutout (cutoutOutline ${box(3, 3, 6, 6).map(P).join(' ')})) (thermal ${P([4.5, 6.4])} ${P([4.5, 5])} (thermalWidth ${n(0.4)}))))`,
    `(copperPour95 (pourType Hatch45Pour) ${net('VCC')} (width ${n(0.2)}) (pourSpacing ${n(0.8)}) (pourBackoff ${n(0.3)}) (useDesignRules True) (thermalType NoTherm) (islandRemoval None) ${poly(box(12, 12, 26, 18))})`,
    `(polyCutOut ${poly(box(40, 2, 44, 4))})`, `(polyCutOut ${poly(box(10, 3, 12, 5))})`, ')',
    '(layerContents (layerNumRef 20)', `(planeObj (width ${n(0.3)}) ${poly(box(17, 8, 27, 18), net('VCC'))} ${net('VCC')})`, line([35, 1], [35, 29], 0.6), ')',
    '(layerContents (layerNumRef 3)', ...edges.flatMap(([a, b]) => [line(a, b, 0.1), line(b, a, 0.3)]), `(arc ${P([4, 15])} (radius ${n(1.5)}) (startAngle 0.0) (sweepAngle 360.0) (width ${n(0.1)}))`, ')',
    '(layerContents (layerNumRef 6)', `(text ${P([25, 27])} "Muster" (textStyleRef "T") (extent ${n(8)} ${n(2.7)}))`, `(text ${P([40, 27])} "TT" (textStyleRef "TT") (justify UpperRight) (rotation 90.0))`, poly(box(46, 1, 48, 2)), ')', `(layerContents (layerNumRef 7) (text ${P([25, 27])} "unten" (textStyleRef "T") (rotation 90.0) (isFlipped True)))`,
    '(layerContents (layerNumRef 12)', line([1, 1], [2, 1], 0.1), `(dimension (dimStyle dim_leader) (dimTextGraphics (dimGraphics (dimGraphic (text ${P([5, 29])} "50" (textStyleRef "T"))) (dimGraphic ${line([0, 29], [5, 29], 0.1)}))))`, '(seltsam 1 2)', ')',
    ...(o.stack ? [`(layersStackup ${[['Oben', '0.035mm'], ['Kern 1', '0.2mm'], ['Masse', '0.035mm'], ['Kern 2', '1.0mm'], ['Innen', '0.035mm'], ['Kern 3', '0.2mm'], ['Unten', '0.035mm']].map(([a, t]) => `(layerStackupData (layerStackupName "${a}") (layerStackupThickness "${t}") (layerStackupDielectricConstant "${a.startsWith('Kern') ? '4.2' : ''}"))`).join(' ')})`] : []), ')'
  ].join('\n')
  // Schlüsselwörter dürfen auch groß geschrieben sein
  return o.upper ? text.replace(/\(([A-Za-z]\w*)/g, (_, w: string) => '(' + w.toUpperCase()) : text
}

console.log('Dateikopf')
ok(isPcadAscii('ACCEL_ASCII "x.pcb"\n(asciiHeader') && isPcadAscii('\uFEFFaccel_ascii "x"') && !isPcadAscii('!PADS-POWERPCB-V9.5-MILS!') && !isPcadAscii('(kicad_pcb'), 'am Kopf erkannt')
ok(/Schaltplan/.test(fails(() => importPcad('ACCEL_ASCII "x.sch"\n(asciiHeader (fileUnits Mil))\n(schematicDesign "S")', 'x'))), 'Schaltplan: eigene Meldung')
ok(isPcadBinary('II\x02\x04 \xa8\x00\r\n\r\n;P-CAD 2002 PCB V17.00.50\r\n') && isPcadBinary('II\x02\x04 \xb0\x00\r\n\r\n;P-CAD 2006 PCB V19') && !isPcadBinary('II\x02\x04 \xa8\x00\r\n\r\n;P-CAD 2002 Schematic V17') && !isPcadBinary('ACCEL_ASCII "P-CAD 2006 PCB"') && !isPcadBinary('II*\x00 Bild'), 'Binärdatei am Anfang erkannt')
ok(/keine Platine/.test(fails(() => importPcad('ACCEL_ASCII "x.lia"\n(library "L")', 'x'))), 'Bibliothek: eigene Meldung')
ok(/nichts darzustellen/.test(fails(() => importPcad('ACCEL_ASCII "x.pcb"\n(pcbDesign "P")', 'x'))), 'leere Platine wird abgelehnt')

console.log('Platine')
const b = importPcad(source('mm', { stack: true }), 'Muster')
ok(b.source === 'pcad' && b.name === 'Muster' && b.copperLayers.join() === 'F.Cu,In1.Cu,In2.Cu,B.Cu', 'Herkunft und Lagen: Reihenfolge der Tabelle, unten zuletzt')
ok(near(b.bbox.maxX - b.bbox.minX, 50) && near(b.bbox.maxY - b.bbox.minY, 30) && near(b.bbox.minY, -30) && b.outline.length === 2 && near(Math.abs(polyArea(b.outline[1])), Math.PI * 1.5 ** 2, 0.05), 'Umriss 50 × 30 mm mit Loch, doppelt gezeichnete Kanten stören nicht')
ok(near(b.thickness, 1.6, 1e-6) && b.stackup?.diel?.length === 3 && near(b.stackup.diel[1].h, 1) && near(b.stackup.diel[0].er, 4.2) && near(b.copperThickness['In1.Cu'], 0.035), `Lagenaufbau aus der Datei (${b.thickness} mm)`)
ok(near(b.maskExpansion, 0.05) && near(pad(b, 'R1', 'A')?.pasteMargin, -0.03), 'Aufweitung von Lack und Lotpaste')

console.log('Bauteile')
ok(at(pad(b, 'R1', 'A')?.at, 9, -10) && at(pad(b, 'R1', 'B')?.at, 11, -10.5) && near(pad(b, 'R1', 'B')?.rot, 90), 'oben bei 0°, Pad 2 eigens gedreht')
ok(at(pad(b, 'R2', 'A')?.at, 20, -9) && at(pad(b, 'R2', 'B')?.at, 19.5, -11), 'oben um 90° gegen den Uhrzeigersinn')
ok(fp(b, 'R3').side === 'bottom' && at(pad(b, 'R3', 'A')?.at, 10, -19) && at(pad(b, 'R3', 'B')?.at, 10.5, -21) && pad(b, 'R3', 'A')!.layers.join() === 'B.Cu,B.Mask,B.Paste', 'unten: erst gedreht, dann gespiegelt')
{ const c = Math.cos(Math.PI / 6), s = Math.sin(Math.PI / 6), p = fp(b, 'R4').pads.find(q => q.num === '2')!; ok(at(p.at, 24 - (c - 0.5 * s), -22 - (s + 0.5 * c)), 'unten schräg um 30°') }
ok(b.footprints.every(f => f.pads.every(p => { const q = rotate(p.local, f.rot); return at(p.at, f.at.x + q.x, f.at.y + q.y, 1e-6) })), 'Bauteilsystem: Ort = Bauteil + gedrehter Pad-Ort, auch unten')
ok(b.nets[pad(b, 'R1', 'A')!.net] === 'VCC' && b.nets[pad(b, 'R1', 'B')!.net] === 'GND' && b.nets[pad(b, 'J1', '1')!.net] === 'VCC', 'Netze über die Pinnamen des Bauteils')
ok(fp(b, 'R1').value === '10k' && fp(b, 'R1').props.MPN === 'MR-10K' && fp(b, 'R1').props.Manufacturer === 'Muster' && fp(b, 'R1').props.LCSC === 'C25804' && near(fp(b, 'J1').height, 8.5), 'Wert, Hersteller, Teilenummer, LCSC-Nummer, Höhe')
ok(fp(b, 'R3').dnp && !fp(b, 'R1').dnp && fp(b, 'X1').excludeFromBom && !fp(b, 'R1').excludeFromBom, '„DNP" erkannt; Bauform ohne Bauteil steht nicht in der Stückliste')
const t1 = fp(b, 'R1').texts.find(t => t.text === 'R1')!, t2 = fp(b, 'R2').texts.find(t => t.text === 'R2')!, t3 = fp(b, 'R3').texts.find(t => t.text === 'R3')!
// Die Mitte des Textkastens (2,7 mm hoch) liegt 0,26 mm über der Mitte der Großbuchstaben (0,38 + 1,42 / 2)
ok(t1?.layer === 'F.SilkS' && at(t1.at, 10.5, -11.74) && t1.rot === 0 && near(t1.size, 1.42) && near(t1.thickness, 0.2), 'Bezeichner am eigenen Platz')
ok(t2?.rot === 90 && at(t2.at, 18.76, -10), 'ohne eigenen Platz gilt der aus der Bauform')
ok(t3?.layer === 'B.SilkS' && t3.mirror && t3.rot === 270 && at(t3.at, 11.74, -21), 'unten: gespiegelt, am eigenen Platz')
ok(fp(b, 'R3').graphics.some(g => g.layer === 'B.SilkS' && g.shape.t === 'arc') && fp(b, 'R3').graphics.some(g => g.layer === 'B.Fab') && fp(b, 'R1').localGraphics.some(g => g.layer === 'F.SilkS'), 'Zeichnung wechselt mit dem Bauteil die Seite')

console.log('Pads und Vias')
const j = pad(b, 'J1', '1', 'thru')!
ok(j.drill?.d === 1 && near(j.size.x, 1.6) && fp(b, 'J1').pads.filter(p => p.num === '1' && p.type === 'connect' && near(p.size.x, 2.4) && near(p.size.y, 1.6)).length === 2, 'Durchsteckpad: außen oval, innen rund')
ok(near(j.join?.gap, 0.3) && near(j.join?.width, 0.4), 'Wärmefalle der Versorgungslage')
const h = fp(b, 'J1').pads.find(p => p.num === '3')!
ok(h.type === 'np_thru' && near(h.drill?.d, 3.2), 'Befestigungsloch ohne Kupfer und Hülse')
const x1 = (n: string) => fp(b, 'X1').pads.filter(p => p.num === n), x4 = x1('4')[0]
ok(x1('1')[0].shape === 'roundrect' && near(x1('1')[0].rratio, 0.25) && says(b, /geschätzt/), 'runde Ecken; der fehlende Radius ist als geschätzt genannt')
ok(near(x1('2')[0].maskGrow, 0.2), 'eigene Lack-Aufweitung')
ok(!x1('3')[0].layers.includes('F.Mask') && near(x1('3')[0].pasteMargin, -0.1), 'Lack geschlossen, eigene Öffnung in der Schablone')
ok(x4.shape === 'custom' && padOutline(x4).some(p => at(p, 39.5, -21)) && padOutline(x4).some(p => at(p, 39.5, -19)) && near(Math.abs(polyArea(padOutline(x4))), 1), 'Vieleck-Pad, gedreht')
const [v1, v2, v3] = [[15, -10.5], [20, -15], [24, -15]].map(([x, y]) => b.vias.find(v => at(v.at, x, y))!)
ok(near(v1.d, 0.6) && near(v1.drill, 0.3) && v1.tentTop === false && v1.tentBottom === false, 'Via ohne Angabe ist vom Lack freigestellt')
ok(near(v2.d, 0.6) && v2.tentTop === undefined && v2.tentBottom === undefined && says(b, /1 Via\(s\) haben je Lage einen anderen Durchmesser/), 'zugedecktes Via; verschiedene Durchmesser werden genannt')
ok(v3.span?.join() === 'F.Cu,In2.Cu', 'Sackloch über seine Lagennummern')
ok(b.footprints.some(f => /^PAD\d/.test(f.ref) && f.value === 'Lötpad' && at(f.at, 45, -25) && b.nets[f.pads[0].net] === 'GND' && f.excludeFromBom), 'einzelnes Pad ohne Bauteil bleibt erhalten')

console.log('Leiterbahnen, Zeichnung und Text')
const arc = b.tracks.find(t => t.m)
ok(!!arc && at(arc.a, 43, -10) && at(arc.b, 41, -12) && at(arc.m, 41 + Math.SQRT2, -10 - Math.SQRT2) && b.nets[arc.net] === 'EINZEL', 'Bogen gegen den Uhrzeigersinn')
ok(b.tracks.filter(t => b.nets[t.net] === 'VCC').length === 4 && b.footprints.filter(f => f.locked).map(f => f.ref).join() === 'R2' && says(b, /1 Leiterbahn\(en\) sind in P-CAD gegen Verschieben gesperrt/), 'Leiterbahnen mit Netz; gesperrtes Bauteil bleibt festgesetzt, die gesperrte Bahn wird genannt')
const m = b.texts.find(t => t.text === 'Muster')!, tt = b.texts.find(t => t.text === 'TT')!, un = b.texts.find(t => t.text === 'unten')!, ob = b.texts.find(t => t.text.startsWith('Oben'))!
ok(m.layer === 'F.SilkS' && at(m.at, 25, -27 - 0.38, 0.01) && near(m.size, 1.42), 'Text: Anker am Textkasten, Grundlinie darüber')
ok(tt.rot === 90 && tt.justify === 'right' && tt.vAlign === 'top' && near(tt.size, 1.95) && tt.thickness > 0.3, 'fette TrueType-Schrift, rechts oben ausgerichtet')
ok(un.mirror && un.rot === 270 && un.layer === 'B.SilkS' && ob.layer === 'F.Cu' && ob.text === 'Oben\nZeile 2' && near(ob.pitch, 1.375 / 0.71), 'gespiegelter Text; Text mit zwei Zeilen auf Kupfer')
ok(b.graphics.some(g => g.layer === 'F.SilkS' && g.shape.t === 'poly' && g.shape.fill) && b.graphics.some(g => g.layer === 'Cmts.User' && g.shape.t === 'line') && b.texts.some(t => t.text === '50'), 'Fläche auf dem Druck, freie Lage, Bemaßung')
const co = b.pourCutouts ?? []
ok(co.some(c => c.layer === 'F.Cu' && c.bans?.join() === 'track,via' && c.part === 'R1') && co.some(c => c.layer === 'B.Cu' && c.bans?.join() === 'pour' && c.part === 'R3') && co.some(c => c.layer === 'B.Cu' && !c.part && c.bans?.join() === 'pour'), 'Sperrflächen und Ausschnitte der Bauformen und der Platine')
ok(co.some(c => c.poly.every(p => p.x > 9 && p.x < 13) && near(Math.abs(polyArea(c.poly)), 1.8 ** 2, 0.01)) && co.some(c => near(Math.abs(polyArea(c.poly)), 8)), 'Ausschnitt in einer Fläche: Kupfer reicht um die halbe Strichbreite hinein')
ok(says(b, /1 × Element\(e\) „seltsam" nicht übernommen/), 'Unbekanntes wird gezählt')

console.log('Kupferflächen')
const pi = (l: string, n: string) => b.pours!.findIndex(p => p.layer === l && b.nets[p.net] === n), zone = (i: number) => b.zones.find(z => z.pour === i)!, inZone = (z: { polys: Vec2[][]; holes?: Vec2[][][] }, x: number, y: number) => z.polys.some((p, i) => pointInPoly(x, y, p) && !z.holes?.[i]?.some(q => pointInPoly(x, y, q)))
const g1 = zone(pi('B.Cu', 'GND'))
{ // Strichmitte 26,8 × 7,8 → 27 × 8 mm; Ausschnitt 3 × 3 → 2,8 × 2,8; Steg 0,4 breit ragt 0,9 mm samt runder Spitze hinein
  const soll = 27 * 8 - 2.8 ** 2 + 0.4 * 0.9 + Math.PI * 0.2 ** 2 / 2
  ok(near(area(g1), soll, 0.06), `gespeicherte Füllung samt Strichbreite: ${area(g1).toFixed(2)} mm² (erwartet ${soll.toFixed(2)})`)
}
ok(inZone(g1, 4.5, -5.2) && !inZone(g1, 3.5, -4) && b.pours![pi('B.Cu', 'GND')].connect === 'relief' && near(b.pours![pi('B.Cu', 'GND')].clearance, 0.25), 'Steg gehört dazu, Ausschnitt bleibt frei')
ok(area(zone(pi('B.Cu', 'VCC'))) > 60 && says(b, /1 Kupferfläche\(n\) stehen ohne Füllung/) && says(b, /1 Kupferfläche\(n\) sind in P-CAD schraffiert/) && near(b.pours![pi('B.Cu', 'VCC')].clearance, 0.2), 'Fläche ohne Füllung wird nach den Regeln gefüllt; Schraffur wird genannt')
const ground = zone(pi('In1.Cu', 'GND')), part = zone(pi('In1.Cu', 'VCC'))
ok(inZone(part, 25, -12) && !inZone(ground, 25, -12) && inZone(ground, 40, -25) && !inZone(ground, 35, -15), 'Versorgungslage: Teilfläche VCC, Rest GND, Trennlinie frei')
ok(inZone(ground, 16.8, -16) && !inZone(ground, 16.9, -16) && !inZone(part, 17.1, -16) && inZone(part, 17.2, -16), 'Trennung der Teilfläche: volle Strichbreite 0,3 mm, je zur Hälfte auf beiden Seiten')
ok(!inZone(ground, 30.75, -5) && inZone(ground, 30.95, -5), 'fremde Bohrung bleibt frei: Abstand aus der Datei ab dem Lochrand')
const shorts = checkLayout(b, 0.03).clashes.filter(c => c.short)
ok(!shorts.length, `keine Kurzschlüsse${shorts.length ? ': ' + shorts.map(c => `${c.what} @${c.at.x.toFixed(2)},${c.at.y.toFixed(2)} ${c.layer}`).join('; ') : ''}`)

console.log('Regeln')
ok(near(b.rules?.clearance, 0.15) && b.rules?.origin === 'aus der P-CAD-Datei' && says(b, /verschiedene Abstände \(0,15 bis 0,25 mm\)/), 'kleinster Abstand der Lagen, Unterschiede werden genannt')
ok(b.rules?.classes?.some(c => c.nets.join() === 'VCC' && near(c.trackWidth, 0.5)) === true, 'Leiterbahnbreite eines Netzes')

console.log('Schreibweisen')
const digest = (x: Board): number[] => [x.thickness, x.bbox.minX, x.bbox.minY, x.bbox.maxX, x.bbox.maxY, ...x.footprints.flatMap(f => [f.at.x, f.at.y, f.rot, ...f.pads.flatMap(p => [p.at.x, p.at.y, p.size.x, p.size.y, p.drill?.d ?? 0, p.maskGrow ?? 0]), ...f.texts.flatMap(t => [t.at.x, t.at.y, t.size])]), ...x.tracks.flatMap(t => [t.a.x, t.a.y, t.b.x, t.b.y, t.w]), ...x.vias.flatMap(v => [v.at.x, v.at.y, v.d, v.drill]), ...x.texts.flatMap(t => [t.at.x, t.at.y, t.size, t.wscale ?? 0]), ...(x.pours ?? []).flatMap(p => [p.clearance, p.minWidth, p.spokeWidth])]
const ref = digest(b), same = (x: Board) => { const q = digest(x); return q.length === ref.length && q.every((v, i) => Math.abs(v - ref[i]) < 2e-3) }
ok(same(importPcad(source('mil', { stack: true }), 'x')), 'in mil: dieselben Maße')
ok(same(importPcad(source('mm', { stack: true, upper: true }), 'x')), 'Schlüsselwörter groß geschrieben')
ok(same(importPcad(source('mm', { stack: true }).replace('(fileUnits mm)', '(fileUnits Mil)').replace(/\((pt|width|holeDiam|shapeWidth|shapeHeight|outsideDiam|insideDiam|spokeWidth|fontHeight|strokeWidth|radius|solderSwell|pasteSwell|planeSwell|localSwell|pourSpacing|pourBackoff|thermalWidth|extent) ([-\d.]+)(?: ([-\d.]+))?\)/g, (_, k, a, c) => `(${k} ${a} mm${c ? ` ${c} mm` : ''})`), 'x')), 'eigene Einheit hinter jeder Zahl geht vor')
ok(says(importPcad(source('mm').replace('(padStyleDef "STIFT"', '(padStyleDef "STIFT" (lochVersatz 1 0)'), 'x'), /1 × Angabe\(n\) „lochversatz" in Pad- und Via-Formen nicht übernommen/), 'unbekannte Angabe an einem Pad wird gezählt')
const nackt = importPcad(source('mm'), 'x')
ok(near(nackt.thickness, 1.6) && says(nackt, /keine Dicke für den Lagenaufbau/), 'fehlender Lagenaufbau wird genannt')
{ // Windows-1251 ohne Angabe im Kopf: „Резистор"
  const ru = String.fromCharCode(0xd0, 0xe5, 0xe7, 0xe8, 0xf1, 0xf2, 0xee, 0xf0), x = importPcad(source('mm').replace('"Widerstand"', `"${ru}"`), 'x')
  ok(fp(x, 'R1').props.Description === 'Резистор' && !fp(x, 'R1').props['Bestückung'], 'kyrillischer Text wird erkannt')
}
ok(says(importPcad(source('mm').split('\n').slice(0, -6).join('\n'), 'x'), /abgeschnitten/) && !says(b, /abgeschnitten/), 'abgeschnittene Datei wird bemerkt')
ok(distToLoop({ x: 25, y: -30 }, b.outline[0]) < 1e-3, 'Umriss liegt auf der Mitte der gezeichneten Kante')

{
  const x = importPcad(source().replaceAll('(attr "PadToLineClearance"', '(attr "PadToPadClearance" "0.03mm" (textStyleRef "T")) (attr "PadToLineClearance"'), 'x')
  ok(near(x.rules?.clearance, 0.15) && says(x, /Von Pad zu Pad erlaubt die Datei 0,03 mm, sonst mindestens 0,15 mm/), 'sehr kleiner Abstand von Pad zu Pad wird nicht zur Grundregel für Leiterbahnen')
}

{
  // eigener kleiner Abstand eines Netzes von Pad zu Pad: gilt nicht für Leiterbahnen; größer als sonst zählt er
  const own = (l: string) => importPcad(source().replace('(attr "Width" "0.5mm")', `(attr "Width" "0.5mm") ${l}`), 'x').rules!.classes.find(c => c.nets.join() === 'VCC')!.clearance
  ok(own('(attr "PadToPadClearance" "0.05mm")') === undefined && near(own('(attr "PadToPadClearance" "0.05mm") (attr "LineToLineClearance" "0.4mm")'), 0.4) && near(own('(attr "PadToPadClearance" "0.6mm")'), 0.6), 'Pad zu Pad senkt den Abstand einer Netzklasse nicht')
}

console.log('Lack, Stege, Ausschnitte, Lagenaufbau')
{
  const src = source('mm', { stack: true }), swell = (g: number) => importPcad(src.replace('(localSwell 0.2)', `(localSwell ${g})`), 'x'), offen = (g: number) => fp(swell(g), 'X1').pads.find(p => p.num === '2')!
  ok(near(offen(-0.1).maskGrow, -0.1) && offen(-0.1).layers.includes('F.Mask') && !offen(-0.3).layers.includes('F.Mask'), 'negative Lack-Aufweitung: kleinere Öffnung, ab der halben Breite geschlossen')
  const viel = (g: number) => fp(importPcad(src.replace('(padStyleDef "VIELECK" (holeDiam 0.0)', `(padStyleDef "VIELECK" (holeDiam 0.0) (useGlobalSwell False) (localSwell ${g})`), 'x'), 'X1').pads.filter(p => p.layers.includes('F.Mask') && Math.hypot(p.at.x - 39, p.at.y + 20) < 0.6).map(p => Math.abs(polyArea(padOutline(p))))
  // Dreieck 2 × 1 mm: Umfang 5,24 mm; rundum 0,1 mm mehr gibt 1 + 0,52 + 0,03 mm²
  ok(!viel(-0.4).length && viel(0.1).length === 1 && near(viel(0.1)[0], 1.555, 0.01), 'Vieleck-Pad: Aufweitung wird beachtet')
  const via = (g: number) => importPcad(src.replace('(viaStyleDef "V" (holeDiam 0.3)', `(viaStyleDef "V" (holeDiam 0.3) (useGlobalSwell False) (localSwell ${g})`), 'x').vias.find(v => at(v.at, 15, -10.5))!
  ok(via(0.05).tentTop === false && via(-0.1).tentTop === false && via(-0.15).tentTop === undefined && via(-0.15).tentBottom === undefined, 'Via: Aufweitung bis auf die Bohrung heißt zugedeckt')
  // Steg ohne eigene Breite: 0,4 mm der Fläche
  const z = importPcad(src.replace(/(\(thermal \(pt [^)]*\) \(pt [^)]*\)) \(thermalWidth 0\.4\)/, '$1'), 'x'), g = z.zones.find(q => q.pour === z.pours!.findIndex(p => p.layer === 'B.Cu' && z.nets[p.net] === 'GND'))!
  ok(near(area(g), area(g1), 0.01), 'Steg ohne Breite nimmt die der Fläche')
  const bau = (more = '') => importPcad(src.replaceAll('"Kern ', '"Isolierung ').replace('(layerStackupName "Isolierung 1")', '(layerStackupName "Isolierung 1") ' + more), 'x').stackup!.diel!.map(d => d.kind).join()
  ok(bau() === 'prepreg,core,prepreg' && bau('(layerStackupMaterial "FR4 Core")') === 'core,core,prepreg', 'vier Lagen: Prepreg außen, Kern innen; ein Materialname geht vor')
  // Ausschnitt einer Bauform auf allen Lagen: Fläche unten mit 0,2 mm Strich, Versorgungslage ohne
  const alle = importPcad(src.replace('(pickpoint (pt 0 0))', `(pickpoint (pt 0 0)) (polyCutOut (pcbPoly (pt -1 -6) (pt 1 -6) (pt 1 -4) (pt -1 -4)))`), 'x').pourCutouts!.filter(c => c.part === 'R1' && c.bans?.join() === 'pour'), wide = (l: string) => { const c = alle.find(q => q.layer === l && near(Math.min(...q.poly.map(p => p.y)), 5, 0.2) || q.layer === l && q.poly.some(p => p.y > -7 && p.y < -3)); return c && Math.max(...c.poly.map(p => p.x)) - Math.min(...c.poly.map(p => p.x)) }
  ok(near(wide('B.Cu'), 1.8) && near(wide('In1.Cu'), 2) && near(wide('F.Cu'), 2), `Ausschnitt über alle Lagen: nur dort kleiner, wo ein Strich hineinreicht (${wide('B.Cu')}, ${wide('In1.Cu')})`)
}

{
  const x = importBoard('x.pcb', new TextEncoder().encode(source().replace('(layerContents (layerNumRef 1)\n', '(layerContents (layerNumRef 1)\n(line (pt 1 1) (pt 1000000000 1) (width 0.2) (netNameRef "GND"))')))
  ok(says(x, /^Unbrauchbare Maße.*1 Leiterbahn\(en\)/) && x.zones.length > 0 && x.tracks.length === b.tracks.length, 'Leiterbahn weiter als 100 m: weggelassen und genannt, Flächen gefüllt')
}

console.log('Weiterverarbeitung')
const back = loadProject(saveProject(b))
ok(back.footprints.length === b.footprints.length && back.source === 'pcad' && back.zones.length === b.zones.length, 'als BoardLab-Projekt gespeichert und wieder geöffnet')
const drc = runDrc(b)
ok(Number.isFinite(drc.errors) && !drc.violations.some(v => /NaN|undefined/.test(v.text)), `Regelprüfung läuft durch (${drc.errors} Fehler, ${drc.warnings} Hinweise)`)

console.log(failed ? `\n${failed} FEHLER` : '\nAlles in Ordnung')
process.exit(failed ? 1 : 0)
