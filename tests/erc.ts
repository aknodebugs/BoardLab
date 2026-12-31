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
{ const two = (v: string) => [net('AUS', { ...pin('U1', '1', 'output', 'OUT'), value: v }, { ...pin('U2', '1', 'output', 'OUT'), value: v }, pin('R1', '1', 'passive'))]; ok(!has(two('LMV7235M5X'), /./, 'error') && !has(two('LM393DR'), /./, 'error') && has(two('LMV7239M5X'), /zwei Ausgänge/, 'error'), 'Komparatoren mit offenem Drain dürfen eine Leitung teilen, Gegentakt nicht') }
ok(has([net('A', pin('U1', '1', 'output'), pin('U2', '5', 'power_out'))], /gegen eine Versorgung/, 'error'), 'Ausgang gegen Versorgungsausgang: Fehler')
ok(has([net('+5V', pin('U1', '3', 'power_out', 'VO'), pin('U2', '3', 'power_out', 'VO'))], /zwei Versorgungsausgänge/, 'error'), 'zwei Regler auf einem Netz: Fehler')
ok(!has([net('+5V', pin('U1', '2', 'power_out', 'VO'), pin('U1', '4', 'power_out', 'VO'), pin('U2', '1', 'power_in', 'VCC'))], /Versorgungsausgänge/), 'zwei gleichnamige Ausgangsbeine desselben Reglers: in Ordnung')
ok(has([net('A', pin('U1', '1', 'output'), pin('U2', '1', 'bidirectional'))], /bidirektional/, 'warn'), 'Ausgang und bidirektional: Warnung')
ok(!has([net('SDA', pin('U1', '1', 'open_collector'), pin('U2', '1', 'open_collector'), pin('R1', '1', 'passive'), pin('U3', '1', 'input'))], /Netz SDA/), 'Open-Collector-Bus mit Pull-up: in Ordnung')
ok(!has([net('A', pin('U1', '1', 'output'), pin('U2', '1', 'input'), pin('U3', '1', 'input'), pin('R1', '1', 'passive'))], /Netz A/), 'ein Ausgang, mehrere Eingänge: in Ordnung')
ok(has([net('A', pin('U1', '9', 'no_connect', 'NC'), pin('U2', '1', 'output'))], /darf laut Symbol nicht beschaltet/, 'error'), 'beschalteter NC-Pin: Fehler')
ok(ercCheck([net('A', pin('U1', '1', 'output'), pin('U2', '1', 'output'), pin('U3', '1', 'output'))]).filter(i => /Netz A/.test(i.text)).length === 1, 'je Netz nur eine Zeile, auch bei drei Ausgängen')
const lineOf = (nets: ErcNet[], re: RegExp) => ercCheck(nets).filter(i => re.test(i.text)).map(i => i.text).join(' | ')
const three = lineOf([net('A', pin('U1', '1', 'output'), pin('U2', '1', 'output'), pin('U3', '7', 'output'), pin('U4', '2', 'input'))], /Netz A/)
ok(/U1 Pin 1/.test(three) && /U2 Pin 1/.test(three) && /ebenso U3 Pin 7 \[Ausgang\]$/.test(three), 'drei Ausgänge: die Zeile nennt alle drei, den Eingang nicht')
ok(/ebenso U3 Pin 5 \(VO\) \[Versorgungsausgang\]/.test(lineOf([net('A', pin('U1', '1', 'output'), pin('U2', '1', 'output'), pin('U3', '5', 'power_out', 'VO'))], /Netz A/)), 'dazu ein Versorgungsausgang: ebenfalls genannt')
ok(!/ebenso/.test(lineOf([net('A', pin('U1', '1', 'output'), pin('U2', '1', 'output'), pin('U3', '2', 'bidirectional')), net('B', pin('U1', '2', 'output'), pin('U4', '1', 'bidirectional'), pin('U5', '1', 'bidirectional'))], /Netz [AB]/)), 'bloße Warnungen am selben Netz verlängern die Zeile nicht')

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
// Prüfpunkte messen, sie speisen nicht
ok(has([vcc(pin('TP1', '1', 'passive'))], /\+3V3 hat keine Quelle.*Prüfpunkt TP1 zählt nicht als Quelle/, 'warn'), 'nur ein Prüfpunkt an der Schiene: Warnung, die ihn nennt')
ok(!has([vcc(pin('TP1', '1', 'passive'), pin('J1', '1', 'passive'))], /Quelle/), 'Prüfpunkt und Stecker: gespeist')
const val = (p: ErcPin, value: string): ErcPin => ({ ...p, value })
/** Signalnetz X, über das Bauteil (a an X, b an +3V3) mit der Schiene verbunden */
const via = (a: ErcPin, b: ErcPin, ...x: ErcPin[]) => [vcc(b), net('X', a, ...x)]
ok(has(via(pin('R1', '1', 'passive'), pin('R1', '2', 'passive'), pin('U3', '1', 'output', 'PG')), /Quelle/), 'Pull-up von einem Signalausgang speist die Schiene nicht')
ok(has(via(val(pin('R1', '1', 'passive'), '4k7'), val(pin('R1', '2', 'passive'), '4k7'), pin('J1', '3', 'passive', 'SDA'), pin('U3', '1', 'bidirectional', 'SDA')), /Quelle/), 'Pull-up einer Steckerleitung (SDA) speist die Schiene nicht')
ok(!has(via(val(pin('R1', '1', 'passive'), '10'), val(pin('R1', '2', 'passive'), '10'), pin('U2', '5', 'power_out', 'VO')), /Quelle/), 'Filterwiderstand vom Regler: gespeist')
ok(!has(via(val(pin('R1', '1', 'passive'), '0R01'), val(pin('R1', '2', 'passive'), '0R01'), pin('J1', '1', 'passive'), pin('U3', '1', 'input', 'IN+')), /Quelle/), 'Messwiderstand hinter dem Stecker, Verstärkereingang am selben Netz: gespeist')
ok(!has(via(val(pin('R1', '1', 'passive'), '47k'), val(pin('R1', '2', 'passive'), '47k'), pin('J1', '1', 'passive')), /Quelle/), 'Vorwiderstand direkt vom Stecker: gespeist')
ok(!has([vcc(val(pin('R1', '2', 'passive'), '100')), net('+5V', pin('U2', '5', 'output', 'VOUT'), val(pin('R1', '1', 'passive'), '100'), pin('U3', '1', 'power_in'))], /Quelle/), 'Regler, dessen Symbol VOUT als „Ausgang" führt: auch über einen Widerstand gespeist')
ok(has([vcc(pin('R1', '2', 'passive')), net('LA', pin('R1', '1', 'passive'), pin('D1', '2', 'passive', 'A')), net('X', pin('D1', '1', 'passive', 'K'), pin('U3', '1', 'output'))], /Quelle/), 'LED von der Schiene in einen Ausgang: speist nicht')
ok(!has([vcc(pin('D1', '1', 'passive', 'K')), net('SW', pin('D1', '2', 'passive', 'A'), pin('L1', '2', 'passive'), pin('U2', '1', 'output', 'SW'))], /Quelle/), 'Diode am Schaltknoten eines Aufwärtswandlers: gespeist')
ok(has(via(pin('Q1', '1', 'input', 'G'), pin('Q1', '2', 'passive', 'S'), pin('J1', '1', 'passive')), /Quelle/) && !has(via(pin('Q1', '3', 'passive', 'D'), pin('Q1', '2', 'passive', 'S'), pin('J1', '1', 'passive')), /Quelle/), 'Transistor: über Drain und Source gespeist, über das Gate nicht')
ok(has(via(pin('K1', 'A1', 'passive'), pin('K1', '11', 'passive'), pin('J1', '1', 'passive')), /Quelle/) && !has(via(pin('K1', '14', 'passive'), pin('K1', '11', 'passive'), pin('J1', '1', 'passive')), /Quelle/), 'Relais: über den Kontakt gespeist, über die Spule nicht')
ok(has([net('GND', pin('U1', '4', 'power_in', 'GND'), pin('C1', '2', 'passive'), pin('U2', '9', 'output', 'LDO2'))], /GND hat keine Quelle/), 'stillgelegter Ausgang an Masse: keine Quelle für Masse')
ok(!has([net('UCAP', pin('U1', '27', 'power_in', 'UCAP'), pin('C3', '1', 'passive'))], /Quelle/), 'Stützpin UCAP: keine Meldung')
ok(!has([net('VINT', pin('U1', '14', 'power_in', 'VINT'), pin('C3', '1', 'passive'))], /Quelle/), 'Stützpin eines eingebauten Reglers (VINT nur am Kondensator): keine Meldung')
const two = ercCheck([vcc(), net('GND', pin('U1', '4', 'power_in', 'GND'), pin('C1', '2', 'passive'))]).filter(i => /Quelle/.test(i.text))
ok(two.length === 1 && /\+3V3 \(U1 Pin 8\)/.test(two[0].text) && /GND \(U1 Pin 4\)/.test(two[0].text), 'mehrere Netze ohne Quelle: eine Zeile, die alle nennt')

console.log('Nur Eingänge')
ok(has([net('EN', pin('U1', '2', 'input', 'RE'), pin('U1', '3', 'input', 'DE'))], /nur Eingänge/, 'warn'), 'zwei Eingänge ohne Treiber: Warnung')
ok(!has([net('EN', pin('U1', '2', 'input'), pin('R1', '1', 'passive'))], /nur Eingänge/), 'Eingang mit Pull-up: in Ordnung')
const inR = [net('EN', pin('U1', '2', 'input', 'EN'), pin('R1', '1', 'passive'))]
ok(has([net('EN', pin('U1', '2', 'input', 'EN'), pin('TP1', '1', 'passive'))], /Netz EN: nur ein Eingang \(U1 Pin 2 \(EN\)\) – niemand legt den Pegel fest, auch TP1 nicht/, 'warn'), 'Eingang nur mit Prüfpunkt: Warnung')
ok(ercCheck([...inR, net('Y', pin('R1', '2', 'passive'), pin('U2', '3', 'input'))]).filter(i => /niemand legt/.test(i.text) && /U1 Pin 2/.test(i.text) && /U2 Pin 3/.test(i.text) && /auch R1 nicht/.test(i.text)).length === 1, 'zwei Eingänge, nur über einen Widerstand verbunden: eine Warnung')
for (const [far, what] of [[net('+3V3', pin('R1', '2', 'passive'), pin('C1', '1', 'passive')), 'Versorgung'], [net('Y', pin('R1', '2', 'passive'), pin('U2', '3', 'output')), 'Ausgang'], [net('Y', pin('R1', '2', 'passive'), pin('J1', '3', 'passive')), 'Stecker'], [net('Y', pin('R1', '2', 'passive')), 'offenes Ende (eigene Meldung)']] as const)
  ok(!has([...inR, far], /niemand legt/), `Eingang über Widerstand an: ${what} – keine Meldung`)
ok(!has([net('NRST', pin('U1', '7', 'input', 'NRST'), pin('C1', '1', 'passive')), net('GND', pin('C1', '2', 'passive'), pin('U1', '8', 'power_in'))], /niemand legt/), 'Eingang nur mit Kondensator (Reset, Sanftanlauf): keine Meldung')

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

// Werte der Widerstände kommen bis zur Prüfung: derselbe Plan mit 0-Ω-Brücke und mit Pull-up
const viaR = (value: string) => {
  let x = addSymbol(emptySchematic(), 'X:BUF', BUF, { x: 50.8, y: 50.8 }); x = addSymbol(x, 'X:BUF', BUF, { x: 101.6, y: 50.8 }); x = addSymbol(x, 'X:R', R, { x: 76.2, y: 25.4 }, { value })
  x = addLabel(x, at(x, 'U1', '2'), 'PG'); x = addLabel(x, at(x, 'R1', '1'), 'PG'); x = addPower(x, '+3V3', at(x, 'R1', '2')); x = addPower(x, '+3V3', at(x, 'U2', '3'))
  return buildNetlist(x).issues.some(i => /Quelle/.test(i.text) && /\+3V3/.test(i.text))
}
ok(viaR('10k') && !viaR('0R'), 'buildNetlist: Ausgang mit 10-kΩ-Pull-up speist +3V3 nicht, über eine 0-Ω-Brücke schon')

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
