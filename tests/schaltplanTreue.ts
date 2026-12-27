// Schaltplan bleibt, was gezeichnet ist: Verschieben, Umbenennen, Kopieren, Verbinden per Text und die Prüfungen dazu.
//   npx tsx tests/schaltplanTreue.ts
import type { LibSymbol } from '../src/core/library/kicadLib'
import { boxSymbol, dipSides, easyedaSymbol, guessPinType, parsePinList } from '../src/core/library/symgen'
import { defaultFpSpec, genFootprint } from '../src/core/library/fpgen'
import type { Board } from '../src/core/model'
import { makeWaiver, splitWaived, type Waivable } from '../src/core/review/waivers'
import { applyRenumber, renamePart, renumber, renumberPlan } from '../src/core/schematic/annotate'
import { connectByText, duplicate, schematicLint } from '../src/core/schematic/connect'
import { ecoPlan } from '../src/core/schematic/eco'
import { moveKept } from '../src/core/schematic/move'
import { inverse, renameInputs, renameSim } from '../src/core/schematic/refs'
import { addLabel, addSymbol, addWires, buildNetlist, emptySchematic, isPowerDef, symbolBox, symbolPins, type Schematic } from '../src/core/schematic/schematic'
import { emptyBoard, syncToBoard } from '../src/core/schematic/toBoard'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }

const two = (name: string, ref: string, a = '~', b = '~'): LibSymbol => ({
  name, extends: '', props: { Reference: ref, Value: name }, units: 1, shapes: [{ unit: 0, t: 'rect', a: { x: -1.016, y: -2.54 }, b: { x: 1.016, y: 2.54 }, fill: 'none' }],
  pins: [{ num: '1', name: a, type: 'passive', at: { x: 0, y: 3.81 }, rot: 270, len: 1.27, unit: 1, hidden: false }, { num: '2', name: b, type: 'passive', at: { x: 0, y: -3.81 }, rot: 90, len: 1.27, unit: 1, hidden: false }]
})
const ic = (name: string, ref: string, pins: [string, string, string][]): LibSymbol => {
  const h = Math.ceil(pins.length / 2)
  return {
    name, extends: '', props: { Reference: ref, Value: name }, units: 1, shapes: [{ unit: 0, t: 'rect', a: { x: -5.08, y: 2.54 }, b: { x: 5.08, y: -2.54 * h }, fill: 'none' }],
    pins: pins.map(([num, nm, type], i) => ({ num, name: nm, type, at: i < h ? { x: -7.62, y: -2.54 * i } : { x: 7.62, y: -2.54 * (i - h) }, rot: i < h ? 0 : 180, len: 2.54, unit: 1, hidden: false }))
  }
}
const R = two('R', 'R'), C = two('C', 'C'), LED = two('LED', 'D', 'K', 'A'), Q = ic('NMOS', 'Q', [['1', 'G', 'input'], ['2', 'S', 'passive'], ['3', 'D', 'passive']])
const J = ic('Stecker', 'J', [['1', 'P1', 'passive'], ['2', 'P2', 'passive']]), MCU = ic('MCU', 'U', [['1', 'VDD', 'power_in'], ['2', 'GND', 'power_in'], ['3', 'IO1', 'bidirectional'], ['4', 'SDA', 'bidirectional'], ['5', 'SCL', 'bidirectional'], ['6', 'IN', 'input']])
const plan = (parts: [string, LibSymbol, string?, string?][], text: string): Schematic => {
  let s = emptySchematic(); parts.forEach(([ref, d, value, fp], i) => { s = addSymbol(s, 'T:' + d.name, d, { x: 25.4 + (i % 6) * 38.1, y: 25.4 + Math.floor(i / 6) * 50.8 }, { ref, value: value ?? d.name, footprint: fp ?? 'T:X2' }) })
  const r = connectByText(s, text, 200); if (r.errors.length) ok(false, 'Aufbau: ' + r.errors.join(' | ')); return r.sch
}
const nets = (s: Schematic) => buildNetlist(s).nets.filter(n => n.pins.length > 1 || n.named).map(n => (n.named ? n.name : '') + '=' + n.pins.map(p => p.ref + '.' + p.num).join('+')).sort().join(' ')
const texts = (s: Schematic) => { const nl = buildNetlist(s); return [...nl.issues, ...schematicLint(s, nl)] }
const says = (s: Schematic, re: RegExp) => texts(s).filter(i => re.test(i.text))

console.log('Verschieben')
{
  let s = addSymbol(addSymbol(emptySchematic(), 'T:R', R, { x: 25.4, y: 25.4 }, { ref: 'R1' }), 'T:R', R, { x: 38.1, y: 25.4 }, { ref: 'R2' })
  s = connectByText(s, 'R1.2 > R2.2\nGND: R1.1').sch
  const r = moveKept(s, [{ k: 'sym', i: 0 }], { x: 0, y: 12.7 })
  ok(!!r.rerouted && nets(r.sch) === nets(s) && Math.abs(r.sch.symbols[0].at.y - s.symbols[0].at.y - 12.7) < 0.01, 'R1 um 12,7 mm nach unten: verschoben, Draht neu geführt, Netze gleich – ' + nets(r.sch))
  ok(r.sch.wires.every(w => w.a.x === w.b.x || w.a.y === w.b.y), 'neu geführte Drähte sind rechtwinklig')
  // R1.1 genau auf R2.1: verbindet GND mit einem fremden Netz
  const t = connectByText(s, '+5V: R2.1').sch, bad = moveKept(t, [{ k: 'sym', i: 0 }], { x: 12.7, y: 0 })
  ok(bad.sch === t && /^Nicht verschoben: Das verbindet .*GND/.test(bad.refused ?? ''), 'Pin auf fremden Pin: nicht verschoben, mit Grund – ' + bad.refused)
  // Pin auf Pin ohne Draht: Beim Wegziehen muss ein Draht entstehen
  let p = addSymbol(addSymbol(emptySchematic(), 'T:R', R, { x: 25.4, y: 25.4 }, { ref: 'R1' }), 'T:R', R, { x: 25.4, y: 33.02 }, { ref: 'R2' })
  const pm = moveKept(p, [{ k: 'sym', i: 1 }], { x: 12.7, y: 0 }); ok(/R1\.2\+R2\.1/.test(nets(p)) && nets(pm.sch) === nets(p), 'zwei Bauteile Pin an Pin: Verbindung bleibt über einen Draht')
  p = addWires(addSymbol(emptySchematic(), 'T:R', R, { x: 25.4, y: 25.4 }, { ref: 'R1' }), [{ x: 38.1, y: 12.7 }, { x: 50.8, y: 12.7 }]); p = addSymbol(p, 'T:R', R, { x: 50.8, y: 16.51 }, { ref: 'R2' })
  const on = moveKept(p, [{ k: 'sym', i: 0 }], { x: 12.7, y: -8.89 })
  ok(/R1\.1 .*R2\.1|R2\.1 .*R1\.1/.test(on.note ?? '') && on.sch !== p, 'offener Pin bewusst auf einen Draht gesetzt: geht, wird gesagt – ' + on.note)
  // Zufallszüge: Kein Zug auf freien Platz ändert je die Netzliste
  const c = plan([['R1', R, '10k'], ['R2', R, '2k2'], ['C1', C, '100n'], ['Q1', Q]], 'R1.2 > R2.1\nC1.1 > Q1.G\nGND: R2.2 C1.2 Q1.S\n+5V: R1.1'), want = nets(c)
  let seed = 3, n = 0, wrong = 0, refused = 0; const rnd = (k: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 8) % k }
  for (let k = 0; k < 400; k++) {
    const i = rnd(c.symbols.length), m = moveKept(c, [{ k: 'sym', i }], { x: 1.27 * (rnd(21) - 10), y: 1.27 * (rnd(21) - 10) }); n++
    if (m.refused) refused++; if (nets(m.sch) !== want && !m.note) wrong++
  }
  ok(!wrong && refused < 0.1 * n, `${n} zufällige Züge: ${wrong} mit geänderten Netzen, ${refused} abgelehnt`)
  ok(isPowerDef(c.defs[c.symbols[4].def]) && symbolBox(c, c.symbols[0]).length === 4 && symbolPins(c, c.symbols[0]).length === 2, 'Aufbau wie erwartet')
}

console.log('Umbenennen und Nummerieren')
const fp = (n: number) => { const f = genFootprint({ ...defaultFpSpec('header'), name: 'X' + n, n }); return { ...f, lib: 'T:X' + n, texts: [{ layer: 'F.SilkS', text: 'REF', at: { x: 0, y: 0 }, rot: 0, size: 1, thickness: 0.15, mirror: false }] } }
{
  const s = plan([['J1', J, 'Klemme'], ['R7', R, '100'], ['R1', R, '10k'], ['C1', C, '100n']], '+12V: J1.1 R7.1 R1.1 C1.1\nGND: J1.2 C1.2 R7.2\nSIG: R1.2')
  let b: Board = { ...syncToBoard(emptyBoard('t'), buildNetlist(s), new Map([['T:X2', fp(2)]])).board, schematic: s }
  b = { ...b, footprints: b.footprints.map(f => ({ ...f, texts: f.texts.map(t => ({ ...t, text: f.ref })) })) }
  const find = (ref: string, w: string): Waivable => ({ area: 'review', kind: 'derate-rpower', severity: 'warn', title: `${ref}: ${w}`, objs: [ref] })
  b.waivers = [makeWaiver(find('R1', '96 % ausgelastet'), 'R1 ist nur kurz an'), makeWaiver({ area: 'erc', kind: 'erc', severity: 'warn', title: 'R1 Pin 2 ist nicht angeschlossen', objs: ['R1 Pin 2 ist nicht angeschlossen'] }, 'Absicht')]
  b.inputs = { t: 1, v: { power: JSON.stringify({ R1: 0.01, R7: 1.44 }), sinks: JSON.stringify({ R7: 'x' }), current: JSON.stringify({ '+12V': [{ ref: 'R7', pad: '1', role: 'load', current: 1 }] }), sim: JSON.stringify({ pins: { 'R7.1': 1 }, closed: { R1: true } }) } }
  b.bench = { loads: [{ net: '+12V', typ: 0.1, ref: 'R7' }] }; b.bringup = { status: { 'pol:R7': 'ok', 'short:+12V': 'ok' }, notes: { 'pol:R1': 'gemessen' } }
  b.settled = [{ key: 'R7 wird heiß', reason: 'bekannt' }]
  const p = renumberPlan(s), n = applyRenumber(b, p), v = Object.fromEntries(Object.entries(n.inputs!.v).map(([k, t]) => [k, JSON.parse(t)]))
  ok(p.changes.map(c => c.from + c.to).join() === 'R7R1,R1R2', 'Ringtausch R7 → R1, R1 → R2')
  const split = (ref: string) => splitWaived([find(ref, '98 % ausgelastet')], n.waivers, x => x).waived.length
  ok(split('R2') === 1 && split('R1') === 0, 'Freigabe folgt dem Bauteil und verdeckt nicht den neuen R1')
  ok(n.waivers![0].reason === 'R2 ist nur kurz an' && n.waivers![1].objs![0] === 'R2 Pin 2 ist nicht angeschlossen', 'auch Begründung und Schaltplanbefund')
  ok(v.power.R2 === 0.01 && v.power.R1 === 1.44 && v.sinks.R1 === 'x' && v.current['+12V'][0].ref === 'R1' && v.sim.pins['R1.1'] === 1 && v.sim.closed.R2 === true, 'Leistungen, Kühlkörper, Ströme und Schalter')
  ok(n.bench!.loads![0].ref === 'R1' && n.bringup!.status['pol:R1'] === 'ok' && n.bringup!.status['short:+12V'] === 'ok' && n.bringup!.notes!['pol:R2'] === 'gemessen' && n.settled![0].key === 'R1 wird heiß', 'Prüfstand, Inbetriebnahme, hingenommene Punkte')
  ok(n.footprints.every(f => f.texts[0].text === f.ref), 'der gedruckte Bezeichner zieht mit')
  const m = renumber(b, p).map, back = renameInputs(n.inputs!.v, inverse(m))
  ok(JSON.stringify(JSON.parse(back.power)) === b.inputs.v.power && renameSim({ gnd: 'GND', flip: { R1: true } }, m).flip.R1 === undefined, 'Rückweg für Rückgängig')

  const i = s.symbols.findIndex(y => y.ref === 'R1'), one = renamePart(b, i, 'R5'), lay = (x: Board, r: string) => JSON.stringify(x.footprints.find(f => f.ref === r)?.pads)
  ok(!!one.map && lay(one.board, 'R5') === lay(b, 'R1') && !ecoPlan(one.board, buildNetlist(one.board.schematic!)).changes.length, 'ein Bauteil umbenannt: Die Platine zieht mit, der Abgleich findet nichts')
  ok(one.board.waivers![0].objs![0] === 'R5', 'seine Freigabe auch')
  const clash = renamePart({ ...b, footprints: [...b.footprints, { ...b.footprints[0], ref: 'R5' }] }, i, 'R5')
  ok(!clash.map && clash.board.schematic!.symbols[i].ref === 'R5' && clash.board.footprints.some(f => f.ref === 'R1'), 'Name liegt auf der Platine schon: nur der Schaltplan ändert sich')
}

console.log('Kopieren')
{
  const net = (name: string) => { const s = plan([['R1', R, '330'], ['D1', LED]], `${name}: R1.2 D1.A\nGND: D1.K`), d = duplicate(s, [{ k: 'sym', i: 0 }, { k: 'sym', i: 1 }], 2); return { d, n: buildNetlist(d.sch).nets.filter(x => /R\d/.test(x.pins.map(p => p.ref).join()) && x.pins.length > 1).length } }
  ok(['LED_A', '5V_LED', '12V_PWM', '3V3_LED', 'BAT_LED'].every(x => net(x).n === 3), 'Signal mit einer Spannung im Namen: je Kopie ein eigenes Netz')
  ok(['V_LOAD', 'V_IN', 'VOUT', '+5V'].every(x => net(x).n === 1), 'Versorgung bleibt gemeinsam')
  ok(net('5V_LED').d.own.join() === '5V_LED' && net('5V_LED').d.shared.join() === 'GND' && net('V_LOAD').d.shared.sort().join() === 'GND,V_LOAD', 'gemeinsame und getrennte Netze werden genannt')
}

console.log('Verbinden per Text')
{
  const REG = ic('REG', 'U', [['1', 'VIN', 'power_in'], ['2', 'GND', 'power_in'], ['3', 'GND', 'power_in'], ['4', 'VOUT', 'power_out'], ['5', 'IN-', 'input'], ['6', 'IN+', 'input']])
  const s0 = plan([['R1', R], ['R2', R], ['R3', R], ['U2', REG]], ''), run = (t: string) => { const r = connectByText(s0, t); return r.errors.length ? 'FEHLER ' + r.errors.join() : nets(r.sch).replace(/^.*?=/, '') }
  ok(['+3.3V: R1.1 R2.1', '3.3V: R1.1 R2.1', '+3.3V:R1.1 R2.1', '+3,3V: R1.1 R2.1'].every(t => run(t) === 'R1.1+R2.1'), 'Netzname mit Dezimalpunkt')
  ok(['R1.1-R2.1', 'R1.1 → R2.1', 'R1.1→R2.1', 'R1.1 - R2.1', 'R1.1 > R2.1'].every(t => run(t) === 'R1.1+R2.1') && run('R1.1-R2.1-R3.1') === 'R1.1+R2.1+R3.1', 'Pfeil und Bindestrich, auch ohne Leerzeichen')
  ok(run('U2.IN- > R1.1') === 'R1.1+U2.5' && run('U2.IN--R1.1') === 'R1.1+U2.5', 'Bindestrich im Pinnamen bleibt')
  ok(/^FEHLER/.test(run('R1.2: R1.1 R2.1')), 'Bauteil.Pin vor dem Doppelpunkt ist kein Netzname')
  const g = connectByText(s0, 'GND: U2.GND'); ok(g.done[0] === 'GND: U2.2, U2.3' && !says(g.sch, /U2 Pin [23] .*nicht angeschlossen/).length, 'alle gleichnamigen Pins, im Ergebnis genannt')
  ok(connectByText(s0, 'GND: U2.2').done[0] === 'GND: U2.2', 'eine Nummer meint einen Pin')
}

console.log('Prüfungen')
{
  const base = '+5V: J1.1 U1.1 C1.1\nGND: J1.2 U1.2 C1.2\n', bp: [string, LibSymbol, string?][] = [['J1', J], ['U1', MCU], ['C1', C, '100n']], led = /ohne Vorwiderstand/
  ok(says(plan([...bp, ['D1', LED], ['Q1', Q]], base + '+5V: D1.A\nD1.K > Q1.D\nGND: Q1.S'), led).length === 1, 'LED über Transistor ohne Widerstand: gemeldet')
  ok(says(plan([...bp, ['D1', LED], ['Q1', Q], ['R1', R, '10k']], base + '+5V: D1.A R1.1\nD1.K > Q1.D\nGND: Q1.S\nR1.2 > U1.IN'), led).length === 1, 'ein Pull-up an derselben Schiene ändert daran nichts')
  ok(!says(plan([...bp, ['D1', LED], ['Q1', Q], ['R1', R, '330']], base + '+5V: D1.A\nD1.K > Q1.D\nQ1.S > R1.1\nGND: R1.2'), led).length, 'Widerstand hinter dem Transistor zählt')
  const chain = (r: string) => plan([...bp, ['D1', LED], ['D2', LED], ['D3', LED], ['R1', R, r]], base + '+12V: D1.A\nD1.K > D2.A\nD2.K > D3.A\nD3.K > R1.1\nGND: R1.2')
  ok(!says(chain('150'), led).length, 'LED-Kette mit Widerstand am Ende: keine Meldung')
  ok(says(chain('0R'), led).length === 1 && /in Reihe mit D2, D3/.test(says(chain('0R'), led)[0].text), 'LED-Kette mit 0-Ω-Brücke: eine Meldung für die Kette')
  ok(!says(plan([...bp, ['D1', LED], ['U2', ic('TLC5947', 'U', [['1', 'OUT0', 'output'], ['2', 'GND', 'power_in']])]], base + '+5V: D1.A\nD1.K > U2.OUT0\nGND: U2.2'), led).length, 'LED am Konstantstromtreiber: keine Meldung')
  const rn = (names: string[]) => ic('RN', 'RN', names.map((n, i) => [String(i + 1), n, 'passive'])), i2c = /I²C|Pull-up/
  const bus = (names: string[], vcc: string) => says(plan([...bp, ['RN1', rn(names), '4k7']], base + `SDA: U1.SDA RN1.1\nSCL: U1.SCL RN1.2\n+5V: ${vcc}`), i2c).map(i => i.text).join(' | ')
  ok(bus(['R1.1', 'R2.1', 'R2.2', 'R1.2'], 'RN1.3 RN1.4') === '', 'Pull-ups im Widerstandsnetzwerk')
  ok(/^SCL: I²C-Leitung ohne/.test(bus(['R1.1', 'R2.1', 'R2.2', 'R1.2'], 'RN1.4')), 'dort fehlt einer: gemeldet')
  ok(/nicht geprüft/.test(bus(['a', 'b', 'c', 'd', 'e'], 'RN1.4')), 'unbekannte Zuordnung: „nicht geprüft", nicht „fehlt"')
  const short = (a: string, b: string) => { let q = addSymbol(emptySchematic(), 'T:R', R, { x: 20.32, y: 20.32 }); for (const n of [a, b]) q = addLabel(q, symbolPins(q, q.symbols[0])[0].at, n); return buildNetlist(q).issues.find(i => /miteinander verbunden/.test(i.text))?.level }
  ok(short('+3V3', 'GND') === 'error' && short('+3V3', '+5V') === 'error' && short('VCC', 'USB_GND') === 'error', 'Masse an Schiene, zwei Spannungen: Fehler')
  ok(short('AGND', 'GND') === 'warn' && short('VCC', '+5V') === 'warn' && short('SDA', 'I2C_SDA') === 'warn', 'AGND/GND, VCC/+5V, zwei Signalnamen: Hinweis')
  const s = plan([...bp], base), sh = connectByText(plan([...bp, ['C2', C]], base), '+3V3: C2.1').sch, pins = symbolPins(sh, sh.symbols[3])
  const nl = buildNetlist(addLabel(sh, pins[0].at, 'GND')); ok(ecoPlan({ ...emptyBoard('t') }, nl).shorts?.length === 1 && !ecoPlan({ ...emptyBoard('t') }, buildNetlist(s)).shorts, 'Abgleich nennt den Kurzschluss, damit vorher gefragt wird')
  const G = ic('X', 'U', [['1', 'VDD', 'power_in'], ['2', 'GND', 'power_in'], ['3', 'IN', 'input'], ['4', 'OUT', 'output']]), firm = /liegt fest an/
  ok(says(plan([['J1', J], ['U1', G]], 'GND: J1.2 U1.OUT U1.2\n+5V: J1.1 U1.1'), firm).length === 1 && says(plan([['J1', J], ['U1', G]], '+5V: J1.1 U1.OUT U1.VDD\nGND: J1.2 U1.2'), firm).length === 1, 'Ausgang an Masse oder an der eigenen Versorgung: Hinweis')
  const F = ic('FT', 'U', [['1', 'VCCIO', 'power_in'], ['2', 'GND', 'power_in'], ['3', '3V3OUT', 'output'], ['4', 'TX', 'output']])
  ok(!says(plan([['J1', J], ['U1', F], ['J2', J]], '+3V3: U1.1 U1.3\nGND: J1.2 U1.2\nTX: U1.4 J2.1'), firm).length, 'Reglerausgang am eigenen Versorgungspin: keine Meldung')
}

console.log('Regler als Quelle')
{
  const src = /keine Quelle|ohne Quelle/
  const feed = (reg: LibSymbol, value = reg.name) => says(plan([['J1', J], ['U1', reg, value], ['U2', MCU], ['C1', C], ['C2', C]], '+5V: J1.1 U1.VIN C1.1\nGND: J1.2 U1.GND C1.2 C2.2 U2.GND\n+3V3: U1.VOUT C2.1 U2.VDD'), src)
  const pas = (n: string) => ic(n, 'U', [['1', 'GND', 'passive'], ['2', 'VOUT', 'passive'], ['3', 'VIN', 'passive']])
  ok(!feed(pas('AMS1117-3.3')).length && !feed(pas('Unbekannt')).length, 'Regler mit lauter passiven Pins: Netz ist gespeist')
  const own = parsePinList('1 VIN\n2 GND\n3 EN\n4 NC\n5 VOUT'); ok(own.map(p => p.type).join() === 'power_in,power_in,passive,no_connect,power_out', 'eigene Pinliste: VOUT ist ein Versorgungsausgang')
  ok(!feed(boxSymbol({ name: 'LDO', prefix: 'U', footprint: '', descr: '', datasheet: '', pins: dipSides(own) })).length, 'selbst angelegter Regler: Netz ist gespeist')
  ok(parsePinList('1 VS\n2 VOUT\n3 GND')[1].type === 'output', 'VOUT ohne Eingangspin (Sensor): Signalausgang')
  ok(['VDDA', 'VDDIO', 'IOVDD', 'VSSA', 'GNDA', 'EPAD', 'VDD_3V3'].every(n => guessPinType(n) === 'power_in') && ['PA0', 'SW', 'EN', 'SDA', 'VCCOK'].every(n => guessPinType(n) === 'passive'), 'Versorgungspins am Namen')
  const P = (n: string, t: string, y: number) => `P~show~0~${n}~370~${y}~180~g${n}~0^^370~${y}^^M 370 ${y} h 10~#880000^^1~383~${y}~0~${t}~start~~~#0000FF^^1~379~${y}~0~${n}~end~~~#0000FF^^0~377~${y}^^0~M 0 0`
  const sym = (pre: string) => easyedaSymbol({ title: 'T', dataStr: { head: { x: 400, y: 300, c_para: { pre, name: 'T' } }, shape: [P('1', 'GND', 290), P('2', 'VOUT', 300), P('3', 'VIN', 310), P('4', 'NC', 320)] } })!.pins.map(p => p.type).join()
  ok(sym('U?') === 'power_in,power_out,power_in,passive' && sym('J?') === 'passive,passive,passive,passive', 'EasyEDA-Symbol ohne Pinarten: Name zählt, bei Steckern nicht')
}

console.log(failed ? `\n${failed} FEHLER` : '\nSchaltplan: alles in Ordnung')
process.exit(failed ? 1 : 0)
