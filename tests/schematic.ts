// Schaltplan-Kern prüfen:  npx tsx tests/schematic.ts [Bibliotheksordner]
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseKicadFootprint, parseKicadSymbols, type LibSymbol } from '../src/core/library/kicadLib'
import {
  addLabel, addPower, addSymbol, addWires, buildNetlist, emptySchematic, mirrorSymbol, moveItems, pickSchAt, removeSchItems, renameSymbol,
  rotateSymbol, snapSch, symbolPins, toggleNc, toSheet, type Schematic
} from '../src/core/schematic/schematic'
import { emptyBoard, isRectBoard, setBoardRect, syncToBoard } from '../src/core/schematic/toBoard'
import { checkLayout } from '../src/core/edit/copper'
import { loadProject, saveProject } from '../src/core/edit/project'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }

// Widerstand wie in der KiCad-Bibliothek: Pin 1 oben, Pin 2 unten
const R: LibSymbol = {
  name: 'R', extends: '', props: { Reference: 'R', Value: 'R' }, units: 1,
  shapes: [{ unit: 0, t: 'rect', a: { x: -1.016, y: -2.54 }, b: { x: 1.016, y: 2.54 }, fill: 'none' }],
  pins: [
    { num: '1', name: '~', type: 'passive', at: { x: 0, y: 3.81 }, rot: 270, len: 1.27, unit: 1, hidden: false },
    { num: '2', name: '~', type: 'passive', at: { x: 0, y: -3.81 }, rot: 90, len: 1.27, unit: 1, hidden: false }
  ]
}
const pinAt = (s: Schematic, ref: string, num: string) => symbolPins(s, s.symbols.find(y => y.ref === ref)!).find(p => p.pin.num === num)!.at

console.log('Geometrie')
const p0 = toSheet({ at: { x: 10, y: 10 }, rot: 0, mirror: false }, { x: 0, y: 3.81 })
ok(p0.x === 10 && p0.y === 6.19, 'y der Symbolzeichnung zeigt nach oben → auf dem Blatt nach oben = kleineres y')
const p90 = toSheet({ at: { x: 10, y: 10 }, rot: 90, mirror: false }, { x: 0, y: 3.81 })
ok(p90.x === 6.19 && p90.y === 10, '90° gegen den Uhrzeigersinn: Pin 1 liegt links')
const pm = toSheet({ at: { x: 0, y: 0 }, rot: 0, mirror: true }, { x: 2, y: 1 })
ok(pm.x === -2 && pm.y === -1, 'Spiegeln tauscht links und rechts')

console.log('Schaltplan aufbauen')
let s = emptySchematic()
s = addSymbol(s, 'Device:R', R, { x: 20.32, y: 10.16 }, { rot: 90, footprint: 'T:R_0603' })
s = addSymbol(s, 'Device:R', R, { x: 40.64, y: 10.16 }, { rot: 90, footprint: 'T:R_0603' })
s = addSymbol(s, 'Device:R', R, { x: 30.48, y: 24.13 }, { footprint: 'T:R_0603' })
s = addSymbol(s, 'Device:R', R, { x: 60.96, y: 10.16 }, { footprint: 'T:R_0603' })
ok(s.symbols.map(y => y.ref).join() === 'R1,R2,R3,R4' && Object.keys(s.defs).length === 1, 'Bezeichner laufen hoch, die Zeichnung liegt nur einmal im Plan')
ok(pinAt(s, 'R1', '2').x === 24.13 && pinAt(s, 'R3', '1').y === 20.32, 'Pins liegen auf dem Raster')
s = addWires(s, [pinAt(s, 'R1', '2'), pinAt(s, 'R2', '1')])                  // R1.2 – R2.1
s = addWires(s, [{ x: 30.48, y: 10.16 }, pinAt(s, 'R3', '1')])               // T-Abzweig nach unten zu R3.1
s = addWires(s, [{ x: 25.4, y: 15.24 }, { x: 35.56, y: 15.24 }])             // kreuzt den Abzweig, ohne Anschluss
s = addLabel(s, pinAt(s, 'R1', '1'), 'VIN')
s = addLabel(s, pinAt(s, 'R4', '1'), 'VIN')
s = addPower(s, 'GND', pinAt(s, 'R2', '2'))
s = addPower(s, 'GND', pinAt(s, 'R3', '2'))
let nl = buildNetlist(s)
const net = (n: string) => nl.nets.find(x => x.name === n)?.pins.map(p => p.ref + ':' + p.num).join() ?? '–'
ok(net('VIN') === 'R1:1,R4:1', 'gleich benannte Beschriftungen verbinden über das Blatt: ' + net('VIN'))
ok(net('GND') === 'R2:2,R3:2', 'Masse-Symbole bilden ein Netz: ' + net('GND'))
ok(net('Net-(R1-2)') === 'R1:2,R2:1,R3:1', 'T-Abzweig verbindet, Netz ohne Namen heißt nach dem ersten Pin: ' + net('Net-(R1-2)'))
ok(nl.wireNet[2] === -1 && nl.issues.filter(i => i.text === 'Draht ohne Anschluss').length === 1, 'kreuzender Draht ist nicht verbunden und wird gemeldet')
ok(nl.issues.some(i => /R4 Pin 2 .*nicht angeschlossen/.test(i.text)), 'offener Pin wird gemeldet')
ok(nl.parts.length === 4 && !nl.parts.some(p => p.ref.startsWith('#')), 'Stückliste ohne Versorgungssymbole')
s = toggleNc(s, pinAt(s, 'R4', '2'))
nl = buildNetlist(s)
ok(!nl.issues.some(i => /R4 Pin 2/.test(i.text)), 'Marke „nicht angeschlossen" nimmt die Meldung weg')
ok(nl.pinNet.get('R4:2') === '' && nl.pinNet.get('R1:1') === 'VIN', 'Netz je Pin')

console.log('Bearbeiten')
const moved = moveItems(s, [{ k: 'sym', i: 2 }], { x: 5.08, y: 2.54 })
ok(net('Net-(R1-2)') === buildNetlist(moved).nets.find(x => x.name === 'Net-(R1-2)')?.pins.map(p => p.ref + ':' + p.num).join(), 'beim Verschieben geht das Drahtende mit, das Netz bleibt')
ok(buildNetlist(moved).nets.find(x => x.name === 'GND')?.pins.length === 2, 'ein Masse-Symbol direkt am Pin geht mit')
const rot = rotateSymbol(s, 3), mir = mirrorSymbol(s, 3)
ok(rot.symbols[3].rot === 90 && mir.symbols[3].mirror && s.symbols[3].rot === 0, 'Drehen und Spiegeln lassen das Original unverändert')
ok(renameSymbol(s, 3, 'R9').symbols[3].ref === 'R9', 'Bezeichner ändern')
ok(buildNetlist(renameSymbol(s, 3, 'R1')).issues.some(i => i.level === 'error' && /doppelt/.test(i.text)), 'doppelter Bezeichner ist ein Fehler')
const pk = pickSchAt(s, { x: 27, y: 10.2 }, 0.5)
ok(pk?.k === 'wire' && pk.i === 0, 'Klick auf den Draht trifft den Draht')
ok(pickSchAt(s, { x: 20.32, y: 10.9 }, 0.5)?.k === 'sym', 'Klick auf den Körper trifft das Symbol')
ok(snapSch(s, { x: 24.4, y: 10.4 }, 1)?.kind === 'pin' && snapSch(s, { x: 28, y: 10.3 }, 1)?.kind === 'wire', 'Fangen: Pin vor Draht')
const cut = removeSchItems(s, [{ k: 'wire', i: 0 }])
ok(buildNetlist(cut).pinNet.get('R1:2') === '' && s.wires.length === cut.wires.length + 1, 'Draht löschen trennt das Netz')
ok(Object.keys(removeSchItems(s, s.symbols.map((_, i) => ({ k: 'sym' as const, i }))).defs).length === 0, 'unbenutzte Zeichnungen verschwinden aus dem Plan')

console.log('Mehrteilige Bauteile und verdeckte Versorgungspins')
const OP: LibSymbol = {
  name: 'Dual', extends: '', props: { Reference: 'U', Value: 'Dual' }, units: 2, shapes: [],
  pins: [
    { num: '1', name: 'OUT', type: 'output', at: { x: 5.08, y: 0 }, rot: 180, len: 2.54, unit: 1, hidden: false },
    { num: '7', name: 'OUT', type: 'output', at: { x: 5.08, y: 0 }, rot: 180, len: 2.54, unit: 2, hidden: false },
    { num: '4', name: 'GND', type: 'power_in', at: { x: 0, y: -5.08 }, rot: 90, len: 2.54, unit: 0, hidden: true }
  ]
}
let m = addSymbol(emptySchematic(), 'X:Dual', OP, { x: 0, y: 0 })
m = addSymbol(m, 'X:Dual', OP, { x: 0, y: 20.32 }, { unit: 2, ref: 'U1' })
m = addWires(m, [{ x: 5.08, y: 0 }, { x: 5.08, y: 20.32 }])
m = addPower(m, 'GND', { x: 50.8, y: 50.8 })
const mn = buildNetlist(m)
ok(mn.parts.length === 1 && !mn.issues.some(i => /doppelt/.test(i.text)), 'zwei Teile, ein Bauteil')
ok(mn.pinNet.get('U1:4') === 'GND', 'verdeckter Versorgungspin hängt am Netz seines Namens')
ok(mn.issues.some(i => /zwei Ausgänge/.test(i.text)), 'zwei Ausgänge auf einem Netz werden gemeldet')
/** Felder von U1 in der Netzliste, wenn Teil A und Teil B diese Felder tragen */
const partOf = (a: Record<string, string> | undefined, b: Record<string, string> | undefined, defProps: Record<string, string> = {}) =>
  buildNetlist({ ...m, defs: { ...m.defs, 'X:Dual': { ...OP, props: { ...OP.props, ...defProps } } }, symbols: m.symbols.map(y => y.ref !== 'U1' ? y : { ...y, props: y.unit === 1 ? a : b }) }).parts.find(p => p.ref === 'U1')!.props ?? {}
const pB = partOf(undefined, { LCSC: 'C7950', MPN: 'LM358DR', Bemerkung: 'nur B' })
ok(pB.LCSC === 'C7950' && pB.MPN === 'LM358DR' && pB.Bemerkung === 'nur B', 'Teilenummern und eigene Felder an Teil B gelten für das Bauteil')
const pAB = partOf({ LCSC: 'C1', MPN: '' }, { 'LCSC Part #': 'C2', MPN: 'LM358' })
ok(pAB.LCSC === 'C1' && !('LCSC Part #' in pAB) && pAB.MPN === 'LM358', 'Widerspruch: der erste Teil mit einem Wert gilt, ein leeres Feld an Teil A verdeckt Teil B nicht')
const pDel = partOf({ LCSC: '' }, undefined, { LCSC: 'C99' })
ok(pDel.LCSC === '' && partOf({ MPN: 'X1' }, { MPN: 'X1' }, { LCSC: 'C99' }).LCSC === 'C99', 'am Bauteil gelöschte Nummer kommt nicht über Teil B aus der Symbolzeichnung zurück, sonst gilt die Zeichnung')
const dupl = buildNetlist({ ...m, symbols: [...m.symbols.filter(y => y.unit !== 2), { ...m.symbols[0], at: { x: 0, y: 60.96 }, props: { MPN: 'FREMD' } }] })
ok(dupl.issues.some(i => /U1 ist doppelt/.test(i.text)) && !dupl.parts.find(p => p.ref === 'U1')!.props?.MPN, 'doppelt vergebener Bezeichner mischt keine Nummern')

console.log('Netznamen in Groß- und Kleinschreibung')
const joined = (a: string, b: string) => {
  let q = addSymbol(emptySchematic(), 'X:Dual', OP, { x: 0, y: 0 }); q = addWires(q, [{ x: 5.08, y: 0 }, { x: 20.32, y: 0 }]); q = addPower(q, a, { x: 5.08, y: 0 }); q = addLabel(q, { x: 20.32, y: 0 }, b)
  return buildNetlist(q).issues.filter(i => /miteinander verbunden/.test(i.text)).map(i => i.text).join()
}
ok(joined('GND', 'gnd') === '' && joined('+3V3', '+3v3') === '', 'GND und gnd sind dasselbe Netz, keine Warnung')
ok(joined('GND', 'VCC') === 'Die Netze GND und VCC sind miteinander verbunden', 'GND und VCC verbunden: Warnung')

console.log('Übernahme auf die Platine')
const fp = parseKicadFootprint(`(footprint "R_0603" (layer "F.Cu")
  (fp_text reference "REF**" (at 0 -1.2) (layer "F.SilkS") (effects (font (size 0.8 0.8) (thickness 0.12))))
  (pad "1" smd rect (at -0.8 0) (size 0.8 0.9) (layers "F.Cu" "F.Mask"))
  (pad "2" smd rect (at 0.8 0) (size 0.8 0.9) (layers "F.Cu" "F.Mask")))`, 'T').footprint
const lib = new Map([[fp.lib, fp]])
ok(fp.lib === 'T:R_0603', 'Footprint-Kennung ' + fp.lib)
const empty = emptyBoard('Test', 40, 30)
ok(isRectBoard(empty) && setBoardRect(empty, 50, 20).bbox.maxX === 50, 'leere Platine, Größe änderbar')
const r1 = syncToBoard(empty, nl, lib)
const padNet = (b: typeof empty, ref: string, num: string) => b.nets[b.footprints.find(f => f.ref === ref)!.pads.find(p => p.num === num)!.net]
ok(r1.placed.join() === 'R1,R2,R3,R4' && r1.missing.length === 0, 'vier Bauteile gesetzt')
ok(r1.board.footprints.every(f => f.at.x > 40), 'neue Bauteile liegen rechts neben der Platine')
ok(padNet(r1.board, 'R1', '1') === 'VIN' && padNet(r1.board, 'R2', '2') === 'GND' && padNet(r1.board, 'R3', '1') === 'Net-(R1-2)' && padNet(r1.board, 'R4', '2') === '', 'Pads tragen die Netze des Schaltplans')
const lay = checkLayout(r1.board)
ok(lay.airwires.length === 4, `die Platine zeigt die offenen Verbindungen als Luftlinien: ${lay.airwires.length}`)
const r2 = syncToBoard(r1.board, nl, lib)
ok(r2.placed.length === 0 && r2.padsChanged === 0 && r2.board === r1.board, 'erneutes Übernehmen ändert nichts')
const r3 = syncToBoard(r1.board, buildNetlist(cut), lib)
ok(r3.padsChanged === 3 && padNet(r3.board, 'R1', '2') === '' && padNet(r3.board, 'R1', '1') === 'VIN' && r3.board.footprints[0].at.x === r1.board.footprints[0].at.x, 'Änderung im Schaltplan ändert nur die betroffenen Pads, Bauteile bleiben liegen')
const r4 = syncToBoard(empty, nl, new Map())
ok(r4.missing.length === 4 && r4.board === empty, 'ohne Footprint wird nichts gesetzt, aber gemeldet')

console.log('Projektdatei')
const back = loadProject(saveProject({ ...r1.board, schematic: s }))
ok(JSON.stringify(back.schematic) === JSON.stringify(s) && buildNetlist(back.schematic!).nets.length === nl.nets.length, 'Schaltplan wird mit dem Projekt gespeichert und wieder gelesen')

// Symbol und Footprint aus Dateien im KiCad-Format: erst selbst geschriebene (laufen überall), dann die der Bibliothek auf diesem Rechner
const MINI_SYM = `(kicad_symbol_lib (version 20231120) (generator "boardlab_test")
  (symbol "Pruefwiderstand" (pin_numbers hide) (pin_names (offset 0)) (in_bom yes) (on_board yes)
    (property "Reference" "R" (at 2.032 0 90)) (property "Value" "Pruefwiderstand" (at 0 0 90)) (property "Footprint" "" (at -1.778 0 90)) (property "Datasheet" "~" (at 0 0 0))
    (symbol "Pruefwiderstand_0_1" (rectangle (start -1.016 -2.54) (end 1.016 2.54) (stroke (width 0.254) (type default)) (fill (type none))))
    (symbol "Pruefwiderstand_1_1"
      (pin passive line (at 0 3.81 270) (length 1.27) (name "~" (effects (font (size 1.27 1.27)))) (number "1" (effects (font (size 1.27 1.27)))))
      (pin passive line (at 0 -3.81 90) (length 1.27) (name "~" (effects (font (size 1.27 1.27)))) (number "2" (effects (font (size 1.27 1.27)))))))
  (symbol "Pruefwiderstand_Klein" (extends "Pruefwiderstand") (property "Reference" "R" (at 0 0 0)) (property "Value" "Pruefwiderstand_Klein" (at 0 0 0))))`
const MINI_FP = `(footprint "R_Pruef_0603" (version 20240108) (generator "boardlab_test") (layer "F.Cu") (attr smd)
  (fp_text reference "REF**" (at 0 -1.43) (layer "F.SilkS")) (fp_text value "R_Pruef_0603" (at 0 1.43) (layer "F.Fab"))
  (fp_line (start -0.24 -0.52) (end 0.24 -0.52) (stroke (width 0.12) (type solid)) (layer "F.SilkS"))
  (pad "1" smd roundrect (at -0.825 0) (size 0.8 0.95) (layers "F.Cu" "F.Paste" "F.Mask") (roundrect_rratio 0.25))
  (pad "2" smd roundrect (at 0.825 0) (size 0.8 0.95) (layers "F.Cu" "F.Paste" "F.Mask") (roundrect_rratio 0.25)))`
/** Zwei übereinander gesetzte Widerstände verbinden, den ersten mit Footprint auf die Platine bringen */
function fromFiles(what: string, symText: string, symbol: string, lib: string, fpText: string, fpLib: string, fpName: string) {
  console.log(what)
  const real = parseKicadSymbols(symText).find(x => x.name === symbol)
  ok(!!real && real.pins.length === 2, `${symbol}: Symbol mit zwei Pins gelesen`); if (!real) return
  let k = addSymbol(emptySchematic(), `${lib}:${symbol}`, real, { x: 25.4, y: 25.4 }, { footprint: `${fpLib}:${fpName}` })
  k = addSymbol(k, `${lib}:${symbol}`, real, { x: 25.4, y: 33.02 })
  const kn = buildNetlist(k)
  ok(k.symbols[0].ref === 'R1' && kn.nets.some(n => n.pins.length === 2), `zwei übereinander gesetzte Widerstände berühren sich an den Pins (${kn.nets.map(n => n.pins.length).join('/')})`)
  const f = parseKicadFootprint(fpText, fpLib).footprint, r = syncToBoard(emptyBoard('K'), kn, new Map([[f.lib, f]]))
  ok(f.lib === `${fpLib}:${fpName}` && r.placed.join() === 'R1' && r.missing.length === 1 && r.noPad.length === 0, 'Footprint wird gesetzt, Pin- und Padnummern passen, der ohne Footprint wird genannt')
  const pads = r.board.footprints[0]?.pads ?? [], mid = kn.nets.find(n => n.pins.length === 2)?.name
  ok(pads.length === 2 && pads.filter(p => r.board.nets[p.net] === mid).length === 1, 'die gemeinsame Verbindung liegt an genau einem Pad')
}
fromFiles('KiCad-Dateien, selbst geschrieben', MINI_SYM, 'Pruefwiderstand', 'Pruef', MINI_FP, 'Pruef_SMD', 'R_Pruef_0603')
const small = parseKicadSymbols(MINI_SYM).find(x => x.name === 'Pruefwiderstand_Klein')
ok(small?.extends === 'Pruefwiderstand', 'abgeleitetes Symbol nennt seine Vorlage')
const libDir = process.argv[2] ?? process.env.BOARDLAB_LIB ?? [join(process.cwd(), '..', 'BoardLab-Bibliothek'), join(process.cwd(), 'resources', 'grundbibliothek')].find(existsSync)!
const symFile = [join(libDir, 'kicad-symbols-master', 'Device.kicad_sym'), join(libDir, 'kicad-symbols-master', 'Device.kicad_symdir', 'R.kicad_sym')].find(existsSync)
const fpFile = join(libDir, 'kicad-footprints-master', 'Resistor_SMD.pretty', 'R_0603_1608Metric.kicad_mod')
if (symFile && existsSync(fpFile)) fromFiles('KiCad-Dateien aus der Bibliothek', readFileSync(symFile, 'utf8'), 'R', 'Device', readFileSync(fpFile, 'utf8'), 'Resistor_SMD', 'R_0603_1608Metric')
else console.log(`(Bibliothek unter ${libDir} ohne Device:R oder R_0603 – übersprungen)`)

console.log(failed ? `\n${failed} Fehler` : '\nAlle Schaltplan-Tests bestanden')
process.exit(failed ? 1 : 0)
