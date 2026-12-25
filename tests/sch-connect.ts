// Schaltplan einfacher: Verbinden per Text, Vervielfältigen, Live-Prüfungen:  npx tsx tests/sch-connect.ts
import type { LibSymbol } from '../src/core/library/kicadLib'
import { isGnd, isSupplyName } from '../src/core/schematic/powerNames'
import { addLabel, addSymbol, buildNetlist, emptySchematic, type Schematic } from '../src/core/schematic/schematic'
import { connectByText, duplicate, findPin, picksInBox, pinDirAt, schematicLint } from '../src/core/schematic/connect'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }

const two = (name: string, ref: string, p1: string, p2: string): LibSymbol => ({
  name, extends: '', props: { Reference: ref, Value: name }, units: 1,
  shapes: [{ unit: 0, t: 'rect', a: { x: -1.016, y: -2.54 }, b: { x: 1.016, y: 2.54 }, fill: 'none' }],
  pins: [
    { num: '1', name: p1, type: 'passive', at: { x: 0, y: 3.81 }, rot: 270, len: 1.27, unit: 1, hidden: false },
    { num: '2', name: p2, type: 'passive', at: { x: 0, y: -3.81 }, rot: 90, len: 1.27, unit: 1, hidden: false }
  ]
})
const R = two('R', 'R', '~', '~'), C = two('C', 'C', '~', '~'), LED = two('LED', 'D', 'K', 'A')
const IC: LibSymbol = {
  name: 'SENSOR', extends: '', props: { Reference: 'U', Value: 'SENSOR' }, units: 1,
  shapes: [{ unit: 0, t: 'rect', a: { x: -5.08, y: -5.08 }, b: { x: 5.08, y: 5.08 }, fill: 'background' }],
  pins: [
    { num: '1', name: 'VDD', type: 'power_in', at: { x: -7.62, y: 2.54 }, rot: 0, len: 2.54, unit: 1, hidden: false },
    { num: '2', name: 'GND', type: 'power_in', at: { x: -7.62, y: -2.54 }, rot: 0, len: 2.54, unit: 1, hidden: false },
    { num: '3', name: 'SDA', type: 'bidirectional', at: { x: 7.62, y: 2.54 }, rot: 180, len: 2.54, unit: 1, hidden: false },
    { num: '4', name: 'SCL', type: 'input', at: { x: 7.62, y: -2.54 }, rot: 180, len: 2.54, unit: 1, hidden: false }
  ]
}

let s: Schematic = emptySchematic()
s = addSymbol(s, 'Device:R', R, { x: 20.32, y: 20.32 })
s = addSymbol(s, 'Device:LED', LED, { x: 30.48, y: 20.32 })
s = addSymbol(s, 'Sensor:SENSOR', IC, { x: 60.96, y: 20.32 })

console.log('Pins finden')
ok(findPin(s, 'R1.2').num === '2' && findPin(s, 'r1:1').num === '1', 'R1.2 und r1:1 (Groß/klein, Doppelpunkt)')
ok(findPin(s, 'D1.A').num === '2' && findPin(s, 'D1.K').num === '1', 'LED-Pins über den Namen A/K')
ok(findPin(s, 'U1.SDA').num === '3', 'IC-Pin über den Namen SDA')
let err = ''; try { findPin(s, 'U1.MISO') } catch (e) { err = (e as Error).message }
ok(/keinen Pin „MISO".*SDA/.test(err), `unbekannter Pin nennt die vorhandenen: ${err}`)
ok(JSON.stringify(pinDirAt(s, findPin(s, 'U1.VDD').at)) === JSON.stringify({ x: -1, y: 0 }), 'Pin-Richtung: VDD zeigt nach links vom Körper weg')

console.log('Verbinden per Text')
let r = connectByText(s, 'R1.2 > D1.A\nGND: D1.K U1.GND\n+3V3: R1.1 U1.VDD')
s = r.sch
let nl = buildNetlist(s)
const net = (p: string) => nl.pinNet.get(p) ?? ''
ok(!r.errors.length && r.done.length === 3, `3 Zeilen ausgeführt: ${r.done.join(' | ')}`)
ok(net('R1:2') !== '' && net('R1:2') === net('D1:2'), 'R1.2 und D1.A per Draht verbunden')
ok(net('D1:1') === 'GND' && net('U1:2') === 'GND' && net('R1:1') === '+3V3' && net('U1:1') === '+3V3', 'GND und +3V3 als Versorgungssymbole')
ok(s.wires.every(w => w.a.x === w.b.x || w.a.y === w.b.y), 'alle Drähte waagerecht oder senkrecht')
r = connectByText(s, 'R1.2 > D1.A; Q9.1 > R1.1')
ok(r.done[0].includes('schon verbunden') && r.errors.length === 1 && /Q9/.test(r.errors[0]), `Doppeltes erkannt, Fehler je Zeile: ${r.errors[0]}`)
const before = s.wires.length
r = connectByText(s, 'U1.SDA - R1.2'); // weit auseinander? 30 mm Grenze
ok(r.errors.length === 0, `Bindestrich als Trenner: ${r.done[0]}`)
ok(r.sch.wires.length > before, '(etwas angelegt)')

console.log('Prüfungen beim Zeichnen')
let lint = schematicLint(s)
ok(!lint.some(k => k.text.includes('ohne Vorwiderstand')), 'LED mit Vorwiderstand: keine Meldung')
ok(lint.some(k => k.text.startsWith('U1: kein Abblockkondensator an +3V3')), 'Sensor ohne 100 nF: gemeldet')
// I²C: SDA/SCL benennen, ohne Pull-up
let t = connectByText(s, 'SDA: U1.SDA; SCL: U1.SCL').sch
t = addSymbol(t, 'Sensor:SENSOR', IC, { x: 60.96, y: 50.8 })
t = connectByText(t, 'SDA: U2.SDA; SCL: U2.SCL; GND: U2.GND; +3V3: U2.VDD').sch
lint = schematicLint(t)
ok(lint.some(k => /^SDA: I²C-Leitung ohne Pull-up/.test(k.text)) && lint.some(k => /^SCL:/.test(k.text)), 'I²C ohne Pull-up: SDA und SCL gemeldet')
t = addSymbol(t, 'Device:R', R, { x: 80, y: 20.32 }); t = addSymbol(t, 'Device:R', R, { x: 90, y: 20.32 })
t = addSymbol(t, 'Device:C', C, { x: 45, y: 35 })
t = connectByText(t, 'SDA: R2.1; +3V3: R2.2; SCL: R3.1; +3V3: R3.2; +3V3: C1.1; GND: C1.2').sch
lint = schematicLint(t)
ok(!lint.some(k => /I²C/.test(k.text)) && !lint.some(k => /Abblock/.test(k.text)), 'mit Pull-ups und 100 nF: keine Meldung mehr')
// LED direkt an der Versorgung
let u = emptySchematic(); u = addSymbol(u, 'Device:LED', LED, { x: 10, y: 10 })
u = connectByText(u, '+5V: D1.A; GND: D1.K').sch
ok(schematicLint(u).some(k => k.text === 'D1: LED ohne Vorwiderstand – ohne Strombegrenzung brennt sie durch'), 'LED direkt an +5V: gemeldet')
let u2 = emptySchematic(); u2 = addSymbol(u2, 'Device:LED', LED, { x: 10, y: 10 })
u2 = connectByText(u2, 'LED_A: D1.A; GND: D1.K').sch
ok(!schematicLint(u2).some(k => /Vorwiderstand/.test(k.text)), 'LED nur mit Kathode an GND: keine Meldung')
// Versorgung ohne Quelle
let v = emptySchematic(); v = addSymbol(v, 'Sensor:SENSOR', IC, { x: 10, y: 10 })
v = connectByText(v, 'VSENS: U1.VDD; GND: U1.GND').sch
v = addSymbol(v, 'Device:R', R, { x: 40.64, y: 40.64 }); v = connectByText(v, 'VSENS: R1.1').sch
const vAll = [...buildNetlist(v).issues, ...schematicLint(v)].filter(k => /Quelle/.test(k.text))
ok(vAll.length === 1 && /VSENS/.test(vAll[0].text), 'Netz mit Versorgungspin ohne Quelle: genau einmal gemeldet')

console.log('Versorgungsnamen')
const yes = ['+5V', '3V3', '3.3V', '+3.3V', '3,3V', '-12V', '12V0', '5V_USB', '5V2_BOOST', 'P3V3', '3V3A', 'VCC', 'VDD_IO', 'VDDIO', 'IOVDD', 'AVDD', 'VDDA', 'VCC3V3', 'VCC5V_EXT', 'VDD_1V8', 'VBUS_5V', 'VIN_RAW', 'VBAT', '+BATT', '/Netzteil/+5V', 'V+']
const no = ['EN_1V8', 'I2C_SCL_3V3', '5V_MONITOR', 'VBAT_SENSE', '3V3_EN', '5V_PG', '5V_BOOT', '3V3_R_C_BOOT', '5V_COMP', 'BAT_TH', '230V_L', 'VINP', 'VREF', 'VINT', 'SDA', 'GND', 'Net-(R1-2)', 'D5V', 'CV1', 'LED5']
const gnd = ['GND', 'AGND', 'PGND2', 'GND_ISO', 'VSS', 'VSSA', '0V', 'Earth', 'GNDPOWER', '/x/GND']
ok(!yes.some(n => !isSupplyName(n)) && !no.some(isSupplyName), 'Schienen erkannt, Signale mit Spannung im Namen nicht: ' + [...yes.filter(n => !isSupplyName(n)), ...no.filter(isSupplyName)].join(' '))
ok(!gnd.some(n => !isGnd(n)) && !yes.some(isGnd) && !['PE', 'SIGNAL', 'AGNOSTIC'].some(isGnd), 'Masse in allen Schreibweisen, auch Earth')
for (const [rail, g] of [['3.3V', 'GND'], ['VDD_IO', 'GND'], ['5V_USB', 'Earth'], ['+3V3', 'Earth']]) {
  let q = emptySchematic(); q = addSymbol(q, 'Sensor:SENSOR', IC, { x: 60.96, y: 20.32 }); q = addSymbol(q, 'Device:R', R, { x: 20.32, y: 20.32 }); q = addSymbol(q, 'Device:R', R, { x: 30.48, y: 20.32 }); q = addSymbol(q, 'Device:C', C, { x: 20.32, y: 60.96 })
  // Schienen nur als Beschriftung, wie im importierten Plan
  for (const [p, n] of [['U1.VDD', 'V1'], ['C1.1', 'V1'], ['R1.1', rail], ['R2.1', rail], ['U1.SDA', 'SDA'], ['R1.2', 'SDA'], ['U1.SCL', 'SCL'], ['R2.2', 'SCL'], ['U1.GND', g], ['C1.2', g]]) q = addLabel(q, findPin(q, p).at, n)
  const hit = schematicLint(q).map(i => i.text)
  ok(!hit.some(t => /Pull-up|Abblock/.test(t)), `Pull-up an ${rail}, Kondensator an ${g}: keine Fehlwarnung ` + hit.join(' | '))
}

console.log('Vervielfältigen')
let w = emptySchematic()
w = addSymbol(w, 'Device:R', R, { x: 10.16, y: 10.16 }); w = addSymbol(w, 'Device:LED', LED, { x: 10.16, y: 22.86 })
w = connectByText(w, 'R1.1 > D1.A; GND: D1.K; +5V: R1.2').sch
const box = picksInBox(w, { x: 0, y: -10 }, { x: 20, y: 40 })
ok(box.filter(p => p.k === 'sym').length >= 2 && box.some(p => p.k === 'wire'), `Rahmen fasst ${box.length} Elemente`)
const dup = duplicate(w, box, 3, 'right')
const nl2 = buildNetlist(dup.sch)
const refs = dup.sch.symbols.filter(y => !y.ref.startsWith('#')).map(y => y.ref).sort()
ok(refs.join() === 'D1,D2,D3,D4,R1,R2,R3,R4', `×3: Bezeichner ${refs.join(', ')}`)
ok(nl2.pinNet.get('D4:1') === 'GND' && nl2.pinNet.get('R3:2') === '+5V', 'Kopien hängen an GND und +5V')
ok(nl2.pinNet.get('R2:1') === nl2.pinNet.get('D2:2') && nl2.pinNet.get('R2:1') !== nl2.pinNet.get('R1:1'), 'jede Kopie hat ihren eigenen Draht R–LED')
ok(nl2.issues.filter(k => k.level === 'error').length === 0, 'keine Fehler (keine doppelten Bezeichner)')
// Netznamen in der Gruppe: eigene je Kopie; Namen, die nach außen führen, bleiben gemeinsam
let g = emptySchematic()
g = addSymbol(g, 'Device:R', R, { x: 10.16, y: 10.16 }); g = addSymbol(g, 'Device:LED', LED, { x: 30.48, y: 10.16 })
g = addSymbol(g, 'Sensor:SENSOR', IC, { x: 80, y: 10.16 })
g = connectByText(g, 'LED_A: R1.1 D1.A; GND: D1.K; DATA: R1.2 U1.SDA').sch
const gb = picksInBox(g, { x: 0, y: -20 }, { x: 45, y: 40 })
const gd = buildNetlist(duplicate(g, gb, 2, 'down').sch)
ok(gd.pinNet.get('R2:1') === 'LED_A_2' && gd.pinNet.get('D3:2') === 'LED_A_3' && gd.pinNet.get('R1:1') === 'LED_A', `inneres Netz je Kopie eigen: ${gd.pinNet.get('R2:1')}, ${gd.pinNet.get('D3:2')}`)
ok(gd.pinNet.get('R3:2') === 'DATA' && gd.pinNet.get('U1:3') === 'DATA', 'Netz zum Sensor (außerhalb) bleibt gemeinsam: DATA')
// nur die Bauteile gewählt (wie nach dem Einsetzen eines Bausteins): Drähte, Netznamen, Versorgung kommen trotzdem mit
const onlySyms = w.symbols.map((y, i) => ({ k: 'sym' as const, i })).filter(p => !w.symbols[p.i].ref.startsWith('#'))
const os = buildNetlist(duplicate(w, onlySyms, 1, 'right').sch)
ok(os.pinNet.get('R2:1') !== undefined && os.pinNet.get('R2:1') === os.pinNet.get('D2:2') && os.pinNet.get('D2:1') === 'GND' && os.pinNet.get('R2:2') === '+5V', 'nur Bauteile gewählt: Kopie ist trotzdem vollständig verdrahtet')
// Draht zu einem nicht gewählten Bauteil bleibt liegen
const half = buildNetlist(duplicate(w, [{ k: 'sym', i: 0 }], 1, 'right').sch)
ok(!half.pinNet.get('R2:1'), `Draht, der zu einem nicht gewählten Bauteil führt, wird nicht kopiert`)
// Bezeichner, die nur auf der Platine stehen (Prüfpunkte, Passermarken), sind vergeben: Kopie springt darüber
const tk = duplicate(w, box, 1, 'right', undefined, ['R2', 'D2', 'D3'])
const tkRefs = tk.sch.symbols.filter(y => !y.ref.startsWith('#')).map(y => y.ref).sort()
ok(tkRefs.join() === 'D1,D4,R1,R3', `vergebene Platinen-Bezeichner übersprungen: ${tkRefs.join(', ')}`)

console.log(failed ? `\n${failed} Fehler` : '\nSchaltplan einfacher: alles in Ordnung')
if (failed) process.exit(1)
