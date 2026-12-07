// Schaltplan-Prüfung nach Pin-Arten und Durchnummerieren:  npx tsx tests/erc.ts
import type { LibSymbol, SymPin } from '../src/core/library/kicadLib'
import { ercCheck, type ErcNet, type ErcPin } from '../src/core/schematic/erc'
import { applyRenumber, renumberPlan } from '../src/core/schematic/annotate'
import { addLabel, addPower, addSymbol, addWires, buildNetlist, emptySchematic, symbolPins, type Schematic } from '../src/core/schematic/schematic'
import { emptyBoard, syncToBoard } from '../src/core/schematic/toBoard'
import type { Board, Footprint } from '../src/core/model'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const pin = (ref: string, num: string, type: string, name = '~'): ErcPin => ({ ref, num, name, type, at: { x: 0, y: 0 } })
const net = (name: string, ...pins: ErcPin[]): ErcNet => ({ name, pins })
const has = (nets: ErcNet[], re: RegExp, level?: 'error' | 'warn') => ercCheck(nets).some(i => re.test(i.text) && (!level || i.level === level))

console.log('Pin-Arten')
ok(has([net('A', pin('U1', '1', 'output'), pin('U2', '1', 'output'))], /zwei Ausgänge/, 'error'), 'Ausgang gegen Ausgang: Fehler')
ok(has([net('A', pin('U1', '1', 'output'), pin('U2', '5', 'power_out'))], /gegen eine Versorgung/, 'error'), 'Ausgang gegen Versorgungsausgang: Fehler')
ok(has([net('+5V', pin('U1', '3', 'power_out', 'VO'), pin('U2', '3', 'power_out', 'VO'))], /zwei Versorgungsausgänge/, 'error'), 'zwei Regler auf einem Netz: Fehler')
ok(!has([net('+5V', pin('U1', '2', 'power_out', 'VO'), pin('U1', '4', 'power_out', 'VO'), pin('U2', '1', 'power_in', 'VCC'))], /Versorgungsausgänge/), 'zwei gleichnamige Ausgangsbeine desselben Reglers: in Ordnung')
ok(has([net('A', pin('U1', '1', 'output'), pin('U2', '1', 'bidirectional'))], /bidirektional/, 'warn'), 'Ausgang und bidirektional: Warnung')
ok(!has([net('SDA', pin('U1', '1', 'open_collector'), pin('U2', '1', 'open_collector'), pin('R1', '1', 'passive'), pin('U3', '1', 'input'))], /Netz SDA/), 'Open-Collector-Bus mit Pull-up: in Ordnung')
ok(!has([net('A', pin('U1', '1', 'output'), pin('U2', '1', 'input'), pin('U3', '1', 'input'), pin('R1', '1', 'passive'))], /Netz A/), 'ein Ausgang, mehrere Eingänge: in Ordnung')
ok(has([net('A', pin('U1', '9', 'no_connect', 'NC'), pin('U2', '1', 'output'))], /darf laut Symbol nicht beschaltet/, 'error'), 'beschalteter NC-Pin: Fehler')
ok(ercCheck([net('A', pin('U1', '1', 'output'), pin('U2', '1', 'output'), pin('U3', '1', 'output'))]).filter(i => /Netz A/.test(i.text)).length === 1, 'je Netz nur eine Zeile, auch bei drei Ausgängen')

console.log('Versorgung ohne Quelle – ohne PWR_FLAG')
const vcc = (...extra: ErcPin[]) => net('+3V3', pin('U1', '8', 'power_in', 'VCC'), pin('C1', '1', 'passive'), ...extra)
ok(has([vcc()], /\+3V3 hat keine Quelle/, 'warn'), 'Versorgungseingang nur am Kondensator: Warnung')
ok(!has([vcc(pin('U2', '2', 'power_out', 'VO'))], /Quelle/), 'Regler am Netz: gespeist')
ok(!has([vcc(pin('J1', '1', 'passive'))], /Quelle/), 'Stecker am Netz: gespeist, ganz ohne PWR_FLAG')
ok(!has([vcc(pin('BT1', '1', 'passive', '+'))], /Quelle/), 'Batterie am Netz: gespeist')
ok(!has([vcc(pin('F1', '2', 'passive')), net('VIN', pin('F1', '1', 'passive'), pin('J1', '1', 'passive'))], /Quelle/), 'über eine Sicherung vom Stecker: gespeist')
ok(!has([vcc(pin('L1', '2', 'passive')), net('SW', pin('L1', '1', 'passive'), pin('U2', '6', 'output', 'SW'))], /Quelle/), 'über die Drossel vom Schaltregler: gespeist')
ok(!has([vcc(pin('D1', 'K', 'passive')), net('A', pin('D1', 'A', 'passive'), pin('Q1', '3', 'passive')), net('B', pin('Q1', '2', 'passive'), pin('J1', '1', 'passive'))], /Quelle/), 'über Diode und Transistor (Verpolschutz): gespeist')
ok(has([vcc(pin('R1', '2', 'passive')), net('X', pin('R1', '1', 'passive'), pin('U3', '1', 'input'))], /Quelle/), 'Widerstand zu einem Netz ohne Quelle hilft nicht')
ok(!has([net('VINT', pin('U1', '14', 'power_in', 'VINT'), pin('C3', '1', 'passive'))], /Quelle/), 'Stützpin eines eingebauten Reglers (VINT nur am Kondensator): keine Meldung')
const two = ercCheck([vcc(), net('GND', pin('U1', '4', 'power_in', 'GND'), pin('C1', '2', 'passive'))]).filter(i => /Quelle/.test(i.text))
ok(two.length === 1 && /\+3V3 \(U1 Pin 8\)/.test(two[0].text) && /GND \(U1 Pin 4\)/.test(two[0].text), 'mehrere Netze ohne Quelle: eine Zeile, die alle nennt')

console.log('Nur Eingänge')
ok(has([net('EN', pin('U1', '2', 'input', 'RE'), pin('U1', '3', 'input', 'DE'))], /nur Eingänge/, 'warn'), 'zwei Eingänge ohne Treiber: Warnung')
ok(!has([net('EN', pin('U1', '2', 'input'), pin('R1', '1', 'passive'))], /nur Eingänge/), 'Eingang mit Pull-up: in Ordnung')

console.log('Im Schaltplan')
const P = (num: string, name: string, type: string, x: number, y: number, rot: number): SymPin => ({ num, name, type, at: { x, y }, rot, len: 2.54, unit: 1, hidden: false })
const R: LibSymbol = { name: 'R', extends: '', props: { Reference: 'R', Value: '10k', Footprint: 'X:R' }, units: 1, shapes: [], pins: [P('1', '~', 'passive', 0, 3.81, 270), P('2', '~', 'passive', 0, -3.81, 90)] }
const BUF: LibSymbol = { name: 'BUF', extends: '', props: { Reference: 'U', Value: 'BUF', Footprint: 'X:U' }, units: 1, shapes: [], pins: [P('1', 'A', 'input', -7.62, 0, 0), P('2', 'Y', 'output', 7.62, 0, 180), P('3', 'VCC', 'power_in', 0, 5.08, 270), P('4', 'GND', 'power_in', 0, -5.08, 90)] }
const at = (s: Schematic, ref: string, num: string) => symbolPins(s, s.symbols.find(y => y.ref === ref)!).find(p => p.pin.num === num)!.at
let s = addSymbol(emptySchematic(), 'X:BUF', BUF, { x: 50.8, y: 50.8 })
s = addSymbol(s, 'X:BUF', BUF, { x: 101.6, y: 50.8 })
s = addWires(s, [at(s, 'U1', '2'), { x: at(s, 'U1', '2').x, y: 38.1 }, { x: at(s, 'U2', '2').x, y: 38.1 }, at(s, 'U2', '2')])
for (const u of ['U1', 'U2']) { s = addPower(s, '+3V3', at(s, u, '3')); s = addPower(s, 'GND', at(s, u, '4')) }
const nl = buildNetlist(s)
ok(nl.issues.some(i => i.level === 'error' && /zwei Ausgänge/.test(i.text) && /U1 Pin 2 \(Y\)/.test(i.text)), 'buildNetlist meldet die Ausgänge gegeneinander mit Pin-Namen')
ok(nl.issues.some(i => /Versorgungsnetze ohne Quelle/.test(i.text) && /\+3V3/.test(i.text) && /GND/.test(i.text)), 'buildNetlist meldet die fehlende Versorgung')

console.log('Neu durchnummerieren')
let a = emptySchematic()
a = addSymbol(a, 'X:R', R, { x: 101.6, y: 25.4 }, { ref: 'R7' })   // oben rechts
a = addSymbol(a, 'X:R', R, { x: 25.4, y: 25.4 }, { ref: 'R3' })    // oben links
a = addSymbol(a, 'X:R', R, { x: 25.4, y: 76.2 }, { ref: 'R1' })    // unten links
a = addSymbol(a, 'X:BUF', BUF, { x: 63.5, y: 50.8 }, { ref: 'U5' })
a = addWires(a, [at(a, 'R7', '2'), { x: at(a, 'R7', '2').x, y: 50.8 }, at(a, 'U5', '2')])   // unbenanntes Netz R7–U5
a = addLabel(a, at(a, 'R3', '1'), 'SIG'); a = addLabel(a, at(a, 'R1', '1'), 'SIG')
a = addPower(a, 'GND', at(a, 'U5', '4'))
const plan = renumberPlan(a)
const m = new Map(plan.changes.map(c => [c.from, c.to]))
ok(plan.parts === 4 && m.get('R3') === 'R1' && m.get('R7') === 'R2' && m.get('R1') === 'R3' && m.get('U5') === 'U1', 'Leserichtung: oben links zuerst, je Buchstabe von 1 an (auch im Ringtausch R1 ↔ R3)')
ok(renumberPlan(applyRenumber({ ...emptyBoard('t'), schematic: a }, plan).schematic!).changes.length === 0, 'nach dem Nummerieren gibt es nichts mehr zu tun')
const cols = new Map(renumberPlan(a, { order: 'columns' }).changes.map(c => [c.from, c.to]))
ok(cols.get('R3') === 'R1' && cols.get('R1') === 'R2' && cols.get('R7') === 'R3', 'spaltenweise: erst die linke Spalte von oben nach unten')
// Platine zieht mit
const fp = (name: string, pads: string[]): Footprint => ({ ref: 'REF**', value: '', lib: 'X:' + name, at: { x: 0, y: 0 }, rot: 0, side: 'top', key: '', name, props: {}, graphics: [], texts: [], models: [],
  pads: pads.map((n, i) => ({ num: n, at: { x: i * 2, y: 0 }, size: { x: 1, y: 1 }, rot: 0, shape: 'rect', type: 'smd', layers: ['F.Cu'], net: 0 })) } as unknown as Footprint)
const before = buildNetlist(a)
const r = syncToBoard(emptyBoard('t'), before, new Map([['X:R', fp('R', ['1', '2'])], ['X:U', fp('U', ['1', '2', '3', '4'])]]))
let b: Board = { ...r.board, schematic: a }
const autoBefore = before.pinNet.get('R7:2')!
b = { ...b, rules: { fab: 'jlc2', clearance: 0.2, trackWidth: 0.2, viaDrill: 0.3, viaDia: 0.6, edge: 0.3, classes: [{ name: 'Signal', nets: [autoBefore, 'SIG'] }], partClearance: { U5: 0.15 }, netCurrent: { [autoBefore]: 0.5 }, netColors: { [autoBefore]: '#123456' } } }
const padNet = (bb: Board, ref: string, num: string) => bb.nets[bb.footprints.find(f => f.ref === ref)!.pads.find(p => p.num === num)!.net]
ok(/^Net-\(R7-2\)$/.test(autoBefore) && padNet(b, 'R7', '2') === autoBefore, `vorher: Netz ${autoBefore} an R7 Pad 2`)
const nb = applyRenumber(b, plan)
const after = buildNetlist(nb.schematic!)
ok(nb.footprints.map(f => f.ref).sort().join() === 'R1,R2,R3,U1', 'Bauteile der Platine heißen wie im Schaltplan')
ok(padNet(nb, 'R2', '2') === after.pinNet.get('R2:2') && after.pinNet.get('R2:2') === 'Net-(R2-2)', 'aus dem Bezeichner gebildeter Netzname zieht mit (Net-(R7-2) → Net-(R2-2))')
ok(padNet(nb, 'R1', '1') === 'SIG' && padNet(nb, 'R3', '1') === 'SIG' && padNet(nb, 'U1', '4') === 'GND', 'benannte Netze bleiben')
ok(nb.footprints.every(f => f.pads.every(p => padNet(nb, f.ref, p.num) === (after.pinNet.get(`${f.ref}:${p.num}`) || nb.nets[p.net]))), 'jedes Pad hängt am selben Netz wie sein Pin im Schaltplan')
ok(nb.rules!.classes[0].nets.join() === 'Net-(R2-2),SIG' && nb.rules!.partClearance!.U1 === 0.15 && nb.rules!.netCurrent!['Net-(R2-2)'] === 0.5, 'Netzklassen, Bauteil-Abstände und Netzströme ziehen mit')
ok(nb.rules!.netColors!['Net-(R2-2)'] === '#123456' && !nb.rules!.netColors![autoBefore], 'Netzfarbe zieht beim Nummerieren mit')
ok(nb.footprints.find(f => f.ref === 'R2')!.at.x === b.footprints.find(f => f.ref === 'R7')!.at.x, 'Lage auf der Platine bleibt')

console.log(failed ? `\n${failed} Fehler` : '\nERC und Nummerieren: alles in Ordnung')
if (failed) process.exit(1)
