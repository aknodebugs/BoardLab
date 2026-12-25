// Zeichnung des Schaltplans: Beschriftungen ohne Überdeckung, Fähnchen, Verbindungspunkte, offene Pins, Angaben eines Bauteils, Druckblätter.
//   npx tsx tests/schematicDraw.ts
import { addLabel, addPower, addSymbol, addWires, buildNetlist, emptySchematic, mirrorSymbol, rotateSymbol, symbolPins, toggleNc, type Schematic } from '../src/core/schematic/schematic'
import type { LibSymbol, SymPin } from '../src/core/library/kicadLib'
import { buildScene, junctions, OWN, overbar, textBox, textWidth, type Box, type Scene } from '../src/renderer/src/schematic/scene'
import { dielOfMpn, partInfo } from '../src/renderer/src/schematic/partInfo'
import { pageSvg, planPages, scaleText, sheetsHtml, smallestText, type SheetOpts } from '../src/renderer/src/schematic/sheets'
import { PAPER } from '../src/renderer/src/schematic/printColors'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }

// ---------- Selbst gebaute Symbole ----------
const pin = (num: string, name: string, x: number, y: number, rot: number, len = 2.54, type = 'passive'): SymPin => ({ num, name, type, at: { x, y }, rot, len, unit: 0, hidden: false })
const two = (ref: string, half: number): LibSymbol => ({ name: ref, extends: '', props: { Reference: ref, Value: ref }, units: 1, shapes: [{ unit: 0, t: 'rect', a: { x: -half, y: -2.54 }, b: { x: half, y: 2.54 }, fill: 'none' }], pins: [pin('1', '~', 0, 5.08, 270), pin('2', '~', 0, -5.08, 90)] })
const IC: LibSymbol = {
  name: 'IC', extends: '', props: { Reference: 'U', Value: 'IC' }, units: 1, shapes: [{ unit: 0, t: 'rect', a: { x: -7.62, y: -10.16 }, b: { x: 7.62, y: 10.16 }, fill: 'background' }],
  pins: [...['VIN', '~{EN}', 'SCL', 'SDA', 'ADC_INPUT_LONG_NAME_1', 'NC'].map((n, i) => pin(String(i + 1), n, -10.16, 7.62 - 2.54 * i, 0)), ...['OUT', 'PG', 'INT', 'GPIO_WITH_LONG_NAME_7', 'A0', 'A1'].map((n, i) => pin(String(12 - i), n, 10.16, 7.62 - 2.54 * i, 180, 2.54, 'output')), pin('13', 'GND', 0, -12.7, 90)]
}
const hit = (a: Box, b: Box, m = 0.02) => Math.min(a[2], b[2]) - Math.max(a[0], b[0]) > m && Math.min(a[3], b[3]) - Math.max(a[1], b[1]) > m
/** Text auf Text oder Text auf Draht; Fähnchen zählen mit ihrer ganzen Fläche */
function clashes(sc: Scene): string[] {
  const out: string[] = [], T = sc.texts.map(t => ({ t: t.t, b: textBox(t), own: t.own }))
  T.forEach((a, i) => { for (const b of T.slice(i + 1)) if (hit(a.b, b.b)) out.push(`${a.t} × ${b.t}`) })
  for (const g of sc.groups) if (g.z === 2) for (const l of g.lines) { const w: Box = [Math.min(l.p[0], l.p[2]) - 0.05, Math.min(l.p[1], l.p[3]) - 0.05, Math.max(l.p[0], l.p[2]) + 0.05, Math.max(l.p[1], l.p[3]) + 0.05]; for (const a of T) if (hit(a.b, w)) out.push(`${a.t} × Draht`) }
  return out
}

console.log('Dichte Schaltung: 5 Kondensatoren im Raster 7,62 mm, IC mit Fähnchen')
let s: Schematic = emptySchematic()
s = addSymbol(s, 'T:IC', IC, { x: 50.8, y: 50.8 }, { value: 'REGLER-IC-3V3' })
for (let i = 0; i < 5; i++) { s = addSymbol(s, 'T:C', two('C', 2.54), { x: 101.6 + 7.62 * i, y: 50.8 }, { value: '100nF/50V X7R' }); s.symbols[s.symbols.length - 1].props = { MPN: 'CC0402KRX7R9BB104' } }
s = addWires(s, [{ x: 101.6, y: 45.72 }, { x: 101.6 + 7.62 * 4, y: 45.72 }]); s = addWires(s, [{ x: 101.6, y: 55.88 }, { x: 101.6 + 7.62 * 4, y: 55.88 }])
s = addPower(s, '+3V3', { x: 101.6, y: 45.72 }); s = addPower(s, 'GND', { x: 101.6, y: 55.88 }); s = addPower(s, 'GNDA', { x: 50.8, y: 63.5 })
const pinAt = (num: string) => symbolPins(s, s.symbols[0]).find(p => p.pin.num === num)!.at
for (const [n, t] of [['3', 'I2C_SCL'], ['4', 'I2C_SDA'], ['12', 'VOUT_RAW']] as const) s = addLabel(s, pinAt(n), t)
s = toggleNc(s, pinAt('6'))
s = addWires(s, [pinAt('5'), { x: pinAt('5').x - 12.7, y: pinAt('5').y }]); s = addLabel(s, pinAt('5'), 'ADC_IN')
const nl = buildNetlist(s), sc = buildScene(s, nl)
const cl = clashes(sc)
ok(!cl.length, `kein Text auf Text oder Draht (${cl.slice(0, 4).join('; ') || 'nichts gefunden'})`)
ok(sc.crowded === 0, `keine Beschriftung ohne freien Platz (${sc.crowded})`)
const say = (t: string) => sc.texts.filter(x => x.t === t)
ok(['C1', 'C2', 'C3', 'C4', 'C5', 'U1'].every(r => say(r).length === 1), 'jeder Bezeichner steht genau einmal da')
ok(sc.texts.some(t => t.t.startsWith('100 nF')), 'Wert in einheitlicher Schreibweise („100 nF")')
ok(say('GND').every(t => t.ink !== 'power') && say('GNDA').length === 1 && say('+3V3').length === 1, 'GND ohne Schrift, andere Massen und Versorgungen mit Namen')

console.log('Pins')
ok(!say('~{EN}').length && say('EN').length === 1 && sc.groups.some(g => g.ink === 'pinName' && g.lines.length === 1), 'invertierter Pin: „EN" mit Überstrich statt ~{EN}')
ok(overbar('~{RST}/PA0').t === 'RST/PA0' && overbar('~{RST}/PA0').bars[0].join() === '0,3', 'Überstrich nur über dem invertierten Teil')
const longL = say('ADC_INPUT_LONG_NAME_1')[0], longR = say('A0')[0]
ok(!!longL && !!longR && !hit(textBox(longL), textBox(longR)), 'lange Pin-Namen links und rechts berühren sich nicht')
const u = sc.parts[0].body
ok(textBox(longL)[0] > u[0] && textBox(say('3')[0])[2] < u[0] + 0.3, 'Pin-Name innen, Pin-Nummer außen')
const open = sc.groups.find(g => g.ink === 'open')?.circles.map(c => c.own) ?? []
const nOpen = symbolPins(s, s.symbols[0]).filter(p => !nl.pinNet.get('U1:' + p.pin.num) && p.pin.num !== '6').length
ok(open.length === nOpen && nOpen > 0, `offene Pins haben einen Ring (${open.length}), der als offen markierte Pin nicht`)
ok(sc.groups.find(g => g.ink === 'nc')?.lines.length === 2, 'bewusst offener Pin hat ein Kreuz')

console.log('Fähnchen')
const flag = (t: string) => { const i = s.labels.findIndex(l => l.text === t), f = sc.flags.find(x => x.i === i)!, line = sc.groups.flatMap(g => g.lines).find(l => l.own === OWN.label + i); return { f, line, at: s.labels[i].at } }
const scl = flag('I2C_SCL'), raw = flag('VOUT_RAW'), adc = flag('ADC_IN')
ok(scl.line!.p[0] === scl.at.x && scl.f.box[2] <= scl.at.x + 0.01, 'links am IC: Spitze am Pin, Fähnchen zeigt nach links')
ok(raw.f.box[0] >= raw.at.x - 0.01, 'rechts am IC: Fähnchen zeigt nach rechts')
ok(Math.abs(adc.f.box[2] - (adc.at.x - 12.7)) < 0.01, 'Name am Pin eines Drahts mit freiem Ende: Fähnchen sitzt am freien Ende')
ok(adc.f.net >= 0 && nl.nets[adc.f.net].name === 'ADC_IN' && nl.nets[adc.f.net].pins.some(p => p.num === '5'), 'das Fähnchen kennt sein Netz mit Pin 5')
{
  // zwei Fähnchen, die sich gegenüberstehen: eins weicht auf den Draht aus
  let q = addWires(addWires(emptySchematic(), [{ x: 0, y: 0 }, { x: 25.4, y: 0 }]), [{ x: 30.48, y: 0 }, { x: 55.88, y: 0 }])
  q = addLabel(addLabel(q, { x: 25.4, y: 0 }, 'NETZ_LINKS'), { x: 30.48, y: 0 }, 'NETZ_RECHTS')
  const c = clashes(buildScene(q, buildNetlist(q)))
  ok(!c.length, `gegenüberstehende Netznamen überdecken sich nicht (${c.join('; ') || 'frei'})`)
  // Netzname genau auf dem gleichnamigen Versorgungszeichen: nicht doppelt schreiben
  q = addLabel(addPower(addWires(emptySchematic(), [{ x: 0, y: 0 }, { x: 0, y: 10.16 }]), '+5V', { x: 0, y: 0 }), { x: 0, y: 0 }, '+5V')
  ok(buildScene(q, buildNetlist(q)).texts.filter(t => t.t === '+5V').length === 1, 'gleicher Name am Versorgungszeichen steht nur einmal')
}

{
  // senkrechtes Drahtende: das Fähnchen verlängert den Draht nach oben und steht nicht daneben
  const q = addLabel(addWires(emptySchematic(), [{ x: 0, y: 0 }, { x: 0, y: 12.7 }]), { x: 0, y: 0 }, 'LED_A'), x = buildScene(q, buildNetlist(q)), t = x.texts.find(z => z.t === 'LED_A')!
  ok(t.up && x.flags[0].box[3] <= 0.01, 'Fähnchen am oberen Drahtende zeigt nach oben')
  // Name mitten auf einem durchlaufenden Draht: Text über der Linie; am Knick ein Fähnchen
  const m = addLabel({ ...emptySchematic(), wires: [0, 1, 2, 3].map(i => ({ a: { x: i * 12.7, y: 0 }, b: { x: i * 12.7 + 12.7, y: 0 } })) }, { x: 25.4, y: 0 }, 'MITTE'), mt = buildScene(m, buildNetlist(m)).texts.find(z => z.t === 'MITTE')!
  ok(!mt.up && mt.y < 0 && mt.y > -1, 'Name auf einem durchlaufenden Draht steht waagrecht über der Linie')
  // Steckersymbol mit Kontaktstück am Pin: der Name beginnt dahinter
  const J: LibSymbol = { ...IC, props: { Reference: 'J', Value: 'J' }, shapes: [...IC.shapes, { unit: 0, t: 'rect', a: { x: -7.62, y: 7.37 }, b: { x: -6.6, y: 7.87 }, fill: 'none' }] }
  const j = buildScene(addSymbol(emptySchematic(), 'T:J', J, { x: 0, y: 0 }), buildNetlist(addSymbol(emptySchematic(), 'T:J', J, { x: 0, y: 0 }))), v = textBox(j.texts.find(z => z.t === 'VIN')!)
  ok(v[0] >= -6.6, 'Pin-Name steht nicht auf dem Kontaktstück des Steckers')
}

console.log('Verbindungspunkte')
{
  let q = addWires(emptySchematic(), [{ x: 0, y: 0 }, { x: 20.32, y: 0 }]); q = addWires(q, [{ x: 10.16, y: 0 }, { x: 10.16, y: 10.16 }]); q = addWires(q, [{ x: 15.24, y: -5.08 }, { x: 15.24, y: 5.08 }])
  const d = junctions(q)
  ok(d.length === 1 && d[0].x === 10.16, 'Abzweig hat einen Punkt, bloße Kreuzung nicht')
  q = { ...q, symbols: [], defs: {} }; q = addSymbol(q, 'T:R', two('R', 1.02), { x: 5.08, y: 5.08 })
  ok(junctions(q).some(p => p.x === 5.08 && p.y === 0), 'Pin mitten auf einem Draht hat einen Punkt')
}

console.log('Gedrehte und gespiegelte Symbole')
for (let r = 0; r < 4; r++) for (const m of [false, true]) {
  let q = addSymbol(emptySchematic(), 'T:IC', IC, { x: 50.8, y: 50.8 }, { value: 'REGLER' })
  for (let k = 0; k < r; k++) q = rotateSymbol(q, 0)
  if (m) q = mirrorSymbol(q, 0)
  const x = buildScene(q, buildNetlist(q)), c = clashes(x), b = x.parts[0].body
  const inside = x.texts.filter(t => t.ink === 'pinName').every(t => { const z = textBox(t); return z[0] > b[0] && z[2] < b[2] && z[1] > b[1] && z[3] < b[3] })
  const outside = x.texts.filter(t => t.ink === 'pinNum').every(t => { const z = textBox(t); return z[2] <= b[0] + 0.05 || z[0] >= b[2] - 0.05 || z[3] <= b[1] + 0.05 || z[1] >= b[3] - 0.05 })
  if (c.length || !inside || !outside) ok(false, `${r * 90}°${m ? ' gespiegelt' : ''}: ${c.slice(0, 2).join('; ')} Namen innen ${inside}, Nummern außen ${outside}`)
}
ok(true, '8 Lagen geprüft: Namen innen, Nummern außen, keine Überdeckung')

console.log('Angaben eines Bauteils')
const C = (value: string, props: Record<string, string> = {}, ref = 'C1') => partInfo({ ref, value, props }, undefined)
ok(C('4u7 25V X5R 10%').specs.join(' ') === '±10 % 25 V X5R' && C('4u7 25V X5R 10%').value === '4,7 µF', `Zusätze aus dem Wertfeld (${C('4u7 25V X5R 10%').value} ${C('4u7 25V X5R 10%').specs.join(' ')})`)
const bare = C('100nF')
ok(!bare.specs.length && bare.rows.filter(r => r.value === null).map(r => r.label).join() === 'Toleranz,Spannung,Dielektrikum', 'nicht genannte Angaben bleiben unbekannt, nichts wird angenommen')
const wrong = C('100nF', { MPN: 'CL05B103KB5NNNC' })
ok(!!wrong.conflict && !wrong.specs.length, `Widerspruch zwischen Wert und Bestellnummer wird gemeldet (${wrong.conflict})`)
ok(C('10k NTC B3950', {}, 'R1').value === '10k NTC B3950', 'Zusätzlicher Text im Wertfeld bleibt im Wortlaut')
ok(C('104').value === '104', 'Zahlencode wird nicht umgeschrieben')
ok(C('10.0005k', {}, 'R1').value === '10.0005k', 'nicht verlustfrei darstellbarer Wert bleibt im Wortlaut')
ok(C('47k', { Tolerance: '+/-1%', 'Power(Watts)': '62.5mW' }, 'R1').specs.join(' ') === '±1 % 62,5 mW', 'Toleranz und Leistung aus den Feldern der Bibliothek')
ok(dielOfMpn('GRM188R71H104KA93D') === 'X7R' && dielOfMpn('CC0402KRX7R9BB104') === 'X7R' && dielOfMpn('CL05B104KO5NNNC') === '', 'Dielektrikum aus der Bestellnummer nur, wenn der Schlüssel bekannt ist')

console.log('Druckblätter')
const o: SheetOpts = { format: 'A4', turn: 'auto', split: 'one', color: true, project: 'Prüfplatine <1>', date: '25.12.2026', rev: 'B', author: 'Werkstatt' }
const pg = planPages(sc, o)
ok(pg.length === 1 && pg[0].w === 297 && pg[0].h === 210, 'breiter Schaltplan: A4 quer von selbst')
ok(pg.every(p => (p.area[2] - p.area[0]) * p.scale <= p.w - 28 + 0.01 && (p.area[3] - p.area[1]) * p.scale <= p.h - 44 + 0.01), 'die Zeichnung passt in den Rahmen und über das Schriftfeld')
const html = sheetsHtml(sc, pg, o, PAPER)
ok(html.includes('@page{size:297mm 210mm') && html.includes('Prüfplatine &lt;1&gt;') && !html.includes('<1>') && !/<img|<image|<script/.test(html), 'Vektorgrafik ohne Bild und Skript, Projektname geschützt eingesetzt')
ok(['25.12.2026', 'Revision', '>B<', '1 / 1', scaleText(pg[0].scale)].every(t => html.includes(t)), 'Schriftfeld mit Datum, Revision, Seite und Maßstab')
ok(!html.match(/NaN|undefined|Infinity/), 'keine ungültigen Zahlen')
const black = pageSvg(sc, pg[0], 1, 1, { ...o, color: false }, PAPER)
ok(!black.includes(PAPER.wire) && !black.includes(PAPER.label), 'Schwarz: keine Farben im Bild')
const big: Schematic = { ...s, sheets: [{ name: 'Netzteil', x0: 0, y0: 0, x1: 250, y1: 170 }, { name: 'Steuerung', x0: 280, y0: 0, x1: 530, y1: 170 }], symbols: [...s.symbols, ...s.symbols.map(y => ({ ...y, at: { x: y.at.x + 280, y: y.at.y }, ref: y.ref.startsWith('#') ? y.ref : y.ref + '0' }))] }
const bs = buildScene(big, buildNetlist(big)), sheets = planPages(bs, { ...o, split: 'sheets' }), tiles = planPages(bs, { ...o, split: 'tiles' })
ok(sheets.map(p => p.title).join() === 'Netzteil,Steuerung', 'mehrseitiger Schaltplan: je Blatt eine Seite mit seinem Namen')
ok(tiles.length > 1 && tiles.every(p => p.scale === 1), `1 : 1: auf ${tiles.length} Seiten verteilt`)
ok(Math.abs(smallestText(bs) * sheets[0].scale - smallestText(bs) * Math.min(1.5, (297 - 28) / (sheets[0].area[2] - sheets[0].area[0]), (210 - 44) / (sheets[0].area[3] - sheets[0].area[1]))) < 1e-9, 'kleinste Schrift auf dem Papier folgt dem Maßstab')

console.log('Tempo: 400 Bauteile')
{
  let q = emptySchematic()
  for (let i = 0; i < 400; i++) { const x = (i % 25) * 25.4, y = Math.floor(i / 25) * 25.4; q = addSymbol(q, 'T:R', two('R', 1.02), { x, y }, { value: '10k 1%', ref: 'R' + (i + 1) }); q.wires.push({ a: { x, y: y - 5.08 }, b: { x: x + 25.4, y: y - 5.08 } }) }
  const n = buildNetlist(q); buildScene(q, n)
  const t = performance.now(), x = buildScene(q, n), ms = performance.now() - t
  ok(ms < 400 && x.crowded === 0, `Zeichenliste mit ${x.texts.length} Texten in ${Math.round(ms)} ms`)
}
ok(textWidth('电阻', 1) > textWidth('ab', 1), 'breite Schriftzeichen bekommen mehr Platz')

if (failed) { console.log(`\n${failed} Fehler`); process.exit(1) }
console.log('\nAlles in Ordnung')
