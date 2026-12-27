// Schaltplanimport aus EasyEDA Pro prüfen (easyeda/importProSch.ts, eprj2.ts, schematic/compare.ts) samt Folgen für
// Polung (Simulation, Inbetriebnahme) und Verlustleistung im Expertenmodus.
//   npx tsx tests/easyedaSchematic.ts
// Mit BOARDLAB_EASYEDA_DIR=<Ordner> werden zusätzlich alle EasyEDA-Projekte darin (.epro2, .epru, .eprj2, .zip)
// geöffnet und Schaltplan ↔ Platine abgeglichen (nur Bericht; ohne Variable übersprungen). Eigene Projekte gehören
// nicht ins Repo – der Pflichttest nutzt nur die kleinen, hier gebauten Dateien.
import { partFields } from '../src/core/easyeda/importProSch'
import { createCipheriv, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { importBoard } from '../src/core/importBoard'
import { importEasyedaProText, parseDocs } from '../src/core/easyeda/importPro'
import { readEprj2 } from '../src/core/easyeda/eprj2'
import { compareLines, compareSchematicBoard } from '../src/core/schematic/compare'
import { buildNetlist } from '../src/core/schematic/schematic'
import { buildCircuit, emptyConfig } from '../src/core/circuit/build'
import { bringupChecklist } from '../src/core/bringup/checklist'
import { classify } from '../src/core/packages'
import { eprj3Board } from '../src/mcp/eprj3'
import type { Board } from '../src/core/model'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const near = (a: number, b: number, e = 1e-3) => Math.abs(a - b) < e
const line = (type: string, id: string, d: unknown) => JSON.stringify({ type, id }) + '||' + JSON.stringify(d) + '|'
const attr = (id: string, parentId: string, key: string, value: unknown, extra: Record<string, unknown> = {}) => line('ATTR', id, { parentId, key, value, ...extra })

// ---------------------------------------------------------------- kleines Projekt: 2 Blätter
// Blatt „Versorgung": J1 (1 = VIN, 2 = GND über Masse-Symbol), Netzport VIN
// Blatt „Anzeige":    VIN → R1 → Draht → LED1 (Pin 1 = A, Pin 2 = K wie die KT-0603R) → GND;
//                     R2 mit Pin 2 „nicht angeschlossen"
const sym2 = (uuid: string, title: string, a: [string, string], b: [string, string]) => [
  line('DOCHEAD', '', { docType: 'SYMBOL', uuid }),
  line('META', 'META', { docType: 2, title }),
  line('RECT', 's1', { dotX1: -10, dotY1: 4, dotX2: 10, dotY2: -4, rotation: 0 }),
  line('PIN', 'p1', { x: -20, y: 0, length: 10, rotation: 0, display: true }),
  attr('p1n', 'p1', 'Pin Number', a[0]), attr('p1m', 'p1', 'Pin Name', a[1]),
  line('PIN', 'p2', { x: 20, y: 0, length: 10, rotation: 180, display: true }),
  attr('p2n', 'p2', 'Pin Number', b[0]), attr('p2m', 'p2', 'Pin Name', b[1])
]
const fp2 = (uuid: string, name: string) => [
  line('DOCHEAD', '', { docType: 'FOOTPRINT', uuid }),
  line('PAD', 'e1', { layerId: 1, num: '1', centerX: -30, centerY: 0, padAngle: 0, hole: null, defaultPad: { padType: 'RECT', width: 30, height: 40, radius: 0 } }),
  line('PAD', 'e2', { layerId: 1, num: '2', centerX: 30, centerY: 0, padAngle: 0, hole: null, defaultPad: { padType: 'RECT', width: 30, height: 40, radius: 0 } }),
  attr('e4', '', 'Footprint', name)
]
const comp = (page: string, id: string, ref: string, sym: string, dev: string, x: number, y: number, rotation = 0) => [
  line('COMPONENT', id, { x, y, rotation, isMirror: false, partId: '' }),
  attr(id + 's', id, 'Symbol', sym), attr(id + 'd', id, 'Designator', ref), attr(id + 'v', id, 'Device', dev)
].map(l => (void page, l))
const flag = (id: string, sym: string, name: string, x: number, y: number) => [
  line('COMPONENT', id, { x, y, rotation: 0, isMirror: false, partId: '' }),
  attr(id + 's', id, 'Symbol', sym), attr(id + 'n', id, 'Name', name)
]
const wire = (id: string, x1: number, y1: number, x2: number, y2: number) => [
  line('WIRE', id, {}), line('LINE', id + 'l', { lineGroup: id, startX: x1, startY: y1, endX: x2, endY: y2 })
]
const pcbComp = (id: string, ref: string, fp: string, dev: string, x: number, nets: [string, string]) => [
  line('COMPONENT', id, { layerId: 1, x, y: -250, angle: 0 }),
  attr(id + 'a', id, 'Footprint', fp), attr(id + 'b', id, 'Designator', ref), attr(id + 'c', id, 'Device', dev),
  line('PAD_NET', JSON.stringify(['PAD_NET', id, '1', 'e1']), { padNet: nets[0] }),
  line('PAD_NET', JSON.stringify(['PAD_NET', id, '2', 'e2']), { padNet: nets[1] })
]
function project(o: { ledPad1?: string; extraLines?: string[] } = {}): string {
  return [
    ...sym2('symR', 'R', ['1', '1'], ['2', '2']),
    ...sym2('symLED', 'LED', ['1', 'A'], ['2', 'K']),
    ...sym2('symJ', 'CONN-2', ['1', '1'], ['2', '2']),
    line('DOCHEAD', '', { docType: 'SYMBOL', uuid: 'symGND' }),
    line('META', 'META', { docType: 18, title: 'GND' }),
    line('POLY', 'g1', { points: [{ x: -6, y: -6 }, { x: 6, y: -6 }], closed: false }),
    line('PIN', 'gp', { x: 0, y: 0, length: 6, rotation: 270, display: false }),
    attr('gpn', 'gp', 'Pin Number', '1'), attr('gpm', 'gp', 'Pin Name', 'GND'),
    line('DOCHEAD', '', { docType: 'SYMBOL', uuid: 'symPort' }),
    line('META', 'META', { docType: 19, title: 'Netport' }),
    line('RECT', 'q1', { dotX1: -16, dotY1: 3, dotX2: -4, dotY2: -3, rotation: 0 }),
    line('PIN', 'qp', { x: 0, y: 0, length: 4, rotation: 180, display: false }),
    attr('qpn', 'qp', 'Pin Number', '1'),
    ...fp2('fpR', 'R0603'), ...fp2('fpLED', 'LED0603'), ...fp2('fpJ', 'HDR-2'),
    line('DOCHEAD', '', { docType: 'DEVICE', uuid: 'devR' }),
    line('META', 'META', { title: '1k', attributes: { 'Supplier Part': 'C21190', 'Manufacturer Part': '0603WAF1001T5E', Footprint: 'fpR' } }),
    line('DOCHEAD', '', { docType: 'DEVICE', uuid: 'devLED' }),
    line('META', 'META', { title: 'KT-0603R', attributes: { 'Supplier Part': 'C2286', Footprint: 'fpLED' } }),
    line('DOCHEAD', '', { docType: 'DEVICE', uuid: 'devJ' }),
    line('META', 'META', { title: 'HDR-2', attributes: { Footprint: 'fpJ' } }),
    line('DOCHEAD', '', { docType: 'DEVICE', uuid: 'devR2' }),
    line('META', 'META', { title: '10k', attributes: { Footprint: 'fpR', 'Add into BOM': 'no' } }),
    // Schaltplan: SCH mit zwei Blättern (y nach oben)
    line('DOCHEAD', '', { docType: 'SCH', uuid: 'sch1' }),
    line('META', 'META', { title: 'Schaltplan', board: 'b1' }),
    line('DOCHEAD', '', { docType: 'SCH_PAGE', uuid: 'pg1' }),
    line('META', 'META', { title: 'Versorgung', schematic: 'sch1', zIndex: 1, yAxisDirection: 'up' }),
    ...comp('pg1', 'k1', 'J1', 'symJ', 'devJ', 0, 0),
    ...flag('k2', 'symPort', 'VIN', -20, 0),
    ...flag('k3', 'symGND', 'GND', 20, 0),
    line('DOCHEAD', '', { docType: 'SCH_PAGE', uuid: 'pg2' }),
    line('META', 'META', { title: 'Anzeige', schematic: 'sch1', zIndex: 2, yAxisDirection: 'up' }),
    ...comp('pg2', 'c1', 'R1', 'symR', 'devR', 0, 0),
    ...comp('pg2', 'c2', 'LED1', 'symLED', 'devLED', 100, 0),
    ...wire('w1', 20, 0, 80, 0),
    ...flag('c3', 'symPort', 'VIN', -20, 0),
    ...flag('c4', 'symGND', 'GND', 120, 0),
    // R2: senkrecht (90°), Pin 1 an Masse, Pin 2 offen mit Marke
    ...comp('pg2', 'c5', 'R2', 'symR', 'devR2', 200, 60, 90),
    ...flag('c6', 'symGND', 'GND', 200, 40),
    attr('c7', 'c5-p2', 'NO_CONNECT', 'yes'),
    line('TEXT', 't1', { x: 0, y: 40, value: 'Anzeige-LED', fontSize: 10 }),
    // Platine
    line('DOCHEAD', '', { docType: 'PCB', uuid: 'pcb1' }),
    line('META', 'META', { board: 'b1' }),
    line('LAYER', '["LAYER",1]', { layerId: 1, layerType: 'TOP', use: true }),
    line('LAYER', '["LAYER",2]', { layerId: 2, layerType: 'BOTTOM', use: true }),
    line('LAYER', '["LAYER",11]', { layerId: 11, layerType: 'OUTLINE', use: true }),
    line('POLY', 'o1', { layerId: 11, width: 10, path: ['R', 0, 0, 2000, 600, 0, 0], netName: '' }),
    ...pcbComp('d1', 'J1', 'fpJ', 'devJ', 200, ['VIN', 'GND']),
    ...pcbComp('d2', 'R1', 'fpR', 'devR', 600, ['VIN', 'LED_A']),
    ...pcbComp('d3', 'LED1', 'fpLED', 'devLED', 1000, [o.ledPad1 ?? 'LED_A', 'GND']),
    ...pcbComp('d4', 'R2', 'fpR', 'devR2', 1400, ['GND', '']),
    ...(o.extraLines ?? [])
  ].join('\n')
}

console.log('Schaltplan aus einem EasyEDA-Pro-Projekt')
const b = importEasyedaProText(project(), 'Fixture')
const s = b.schematic!
ok(!!s, 'Schaltplan wird mit der Platine übernommen')
const refs = s.symbols.filter(y => !y.def.startsWith('power:')).map(y => y.ref).sort()
ok(JSON.stringify(refs) === JSON.stringify(['J1', 'LED1', 'R1', 'R2']), `Bauteile aus beiden Blättern: ${refs.join(', ')}`)
ok(s.sheets?.length === 2 && s.sheets[0].name === 'Versorgung' && s.sheets[1].name === 'Anzeige' && s.sheets[1].x0 > s.sheets[0].x1, `zwei Blätter nebeneinander, benannt und nach zIndex geordnet (${s.sheets?.map(x => x.name).join(', ')})`)
ok(s.symbols.filter(y => y.def === 'power:GND').length === 3, 'Masse-Symbole werden BoardLab-Versorgungssymbole')
ok(s.labels.filter(l => l.text === 'VIN').length === 2, 'Netzports werden Netzlabels')
ok(s.nc.length === 1, 'Nicht-angeschlossen-Marke am Pin übernommen')
ok(!!s.notes?.some(n => n.text === 'Anzeige-LED'), 'freier Text als Notiz')
{
  // Der Punkt der Datei gilt für den ganzen Block; die Notiz nennt die Grundlinie der ersten Zeile (10 Einheiten = 2,54 mm, je Zeile 3,175 mm)
  const t = (id: string, more: Record<string, unknown>) => line('TEXT', id, { x: 0, y: 40, fontSize: 10, value: id + '\nzwei\ndrei', ...more })
  const q = importEasyedaProText(project().split('\n').flatMap(l => l.includes('Anzeige-LED') ? [l, t('unten', {}), t('oben', { align: 'LEFT_TOP' }), t('mitte', { align: 'CENTER_MIDDLE' })] : [l]).join('\n'), 'T').schematic!, at = (n: string) => q.notes!.find(x => x.text.startsWith(n))!.at, ref = q.notes!.find(x => x.text === 'Anzeige-LED')!.at
  const nah = (a: number, b: number) => Math.abs(a - b) < 0.02
  ok(nah(at('unten').y, ref.y - 2 * 3.175) && nah(at('oben').y, ref.y + 0.7 * 2.54) && nah(at('mitte').y, ref.y + 0.35 * 2.54 - 3.175), 'mehrzeilige Notiz: ohne Angabe steht die letzte Zeile am Punkt, sonst nach der Ausrichtung')
  ok(nah(at('unten').x, ref.x) && at('mitte').x < ref.x - 3, 'mittig ausgerichteter Text beginnt links vom Punkt')
}
const r1 = s.symbols.find(y => y.ref === 'R1')!, r2 = s.symbols.find(y => y.ref === 'R2')!
ok(r1.value === '1k' && r1.props?.LCSC === 'C21190' && r1.props?.MPN === '0603WAF1001T5E' && r1.footprint === 'EasyEDA:R0603', `Felder vom Bauteiltyp: Wert, LCSC, MPN, Footprint (${r1.value}, ${r1.props?.LCSC}, ${r1.footprint})`)
ok(!!r2.dnp, '„Add into BOM: no" → nicht bestücken')
ok(b.warnings.filter(w => /„nicht bestückt" übernommen.*Add into BOM.*R2/.test(w)).length === 1, 'die Annahme wird einmal genannt, nicht je Platine und Schaltplan')
ok(near(s.sheets![1].x0 - s.sheets![0].x0, s.sheets![1].x0 - s.sheets![0].x0) && r1.at.x > s.sheets![1].x0, 'Bauteile des zweiten Blatts liegen in dessen Rahmen')

console.log('Netzliste und Abgleich mit der Platine')
const nl = buildNetlist(s)
const netOf = (ref: string, num: string) => nl.nets.find(n => n.pins.some(p => p.ref === ref && p.num === num))
ok(netOf('J1', '1') === netOf('R1', '1') && netOf('J1', '1')?.name === 'VIN', 'Netzport VIN verbindet die Blätter')
ok(netOf('J1', '2') === netOf('LED1', '2') && netOf('LED1', '2') === netOf('R2', '1') && netOf('R2', '1')?.name === 'GND', 'Masse über drei Symbole, auch am gedrehten R2')
ok(netOf('R1', '2') === netOf('LED1', '1'), 'Draht R1.2 – LED1.1')
const cmp = compareSchematicBoard(b)
ok(cmp.pins.length === 0 && cmp.onlySch.length === 0 && cmp.onlyPcb.length === 0, `kein Unterschied zur Platine: ${compareLines(cmp)[0]}`)
ok(cmp.renamed.some(x => x.pcb === 'LED_A'), 'Netz ohne Namen im Schaltplan ↔ LED_A auf der Platine: nur umbenannt')
ok((b.warnings ?? []).some(w => /Abgleich Schaltplan ↔ Platine: alle/.test(w)), 'Abgleich steht in den Import-Hinweisen')
const bad = importEasyedaProText(project({ ledPad1: 'VIN' }), 'Fixture')
const cmpBad = compareSchematicBoard(bad)
ok(cmpBad.pins.length > 0 && compareLines(cmpBad).join(' ').includes('LED1'), `abweichendes Pad (LED1.1 auf VIN) wird gemeldet: ${compareLines(cmpBad).slice(1, 2).join('').trim()}`)

console.log('Symbole: Bezugspunkt, Pin-Art, Drehung, Spiegelung, Fahnen, Kurzschluss, Bus')
{
  /** Symbol mit beliebig vielen Pins; type je Pin, origin = Bezugspunkt der Zeichnung */
  const symN = (uuid: string, pins: [string, string, string, number, number][], origin = [0, 0], kind = 2, title = uuid) => [
    line('DOCHEAD', '', { docType: 'SYMBOL', uuid }), line('META', 'META', { docType: kind, title }), line('CANVAS', 'CANVAS', { originX: origin[0], originY: origin[1] }), line('RECT', 'r', { dotX1: origin[0] - 5, dotY1: origin[1] + 5, dotX2: origin[0] + 5, dotY2: origin[1] - 5, rotation: 0 }),
    ...pins.flatMap(([num, name, type, x, y], i) => [line('PIN', 'p' + i, { x: x + origin[0], y: y + origin[1], length: 10, rotation: x < 0 ? 0 : 180, display: true }), attr('n' + i, 'p' + i, 'Pin Number', num), attr('m' + i, 'p' + i, 'Pin Name', name), ...(type ? [attr('t' + i, 'p' + i, 'Pin Type', type)] : [])])]
  const at = (id: string, ref: string, sym: string, x: number, y: number, rotation = 0, isMirror = false) => [line('COMPONENT', id, { x, y, rotation, isMirror, partId: '' }), ...(sym ? [attr(id + 's', id, 'Symbol', sym)] : []), attr(id + 'd', id, 'Designator', ref)]
  const net = (id: string, name: string, x1: number, y1: number, x2: number, y2: number) => [...wire(id, x1, y1, x2, y2), ...(name ? [attr(id + 'n', id, 'NET', name)] : [])]
  const k = 20 * Math.SQRT1_2
  const x = importEasyedaProText([
    ...symN('ic', [['1', '~RST~/PA0', 'IN', -20, 10], ['2', '~CS', 'IN', -20, -10], ['3', 'VOUT', 'IN', 20, 0]], [10, -100]), ...symN('typ', [['1', 'EN', 'IN', -20, 0], ['2', 'VDD', 'Power', 20, 10], ['3', 'Q', 'OUT', 20, -10]]), ...symN('zwei', [['1', '1', 'IN', -20, 0], ['2', '2', 'IN', 20, 0]]),
    ...symN('fahne', [['1', '1', '', 0, 0]], [0, 0], 18, 'Power-VCC'), ...symN('kurz', [['1', '1', 'IN', -10, 0], ['2', '2', 'IN', 10, 0]], [0, 0], 22, 'Short-Symbol'),
    line('DOCHEAD', '', { docType: 'DEVICE', uuid: 'dZwei' }), line('META', 'META', { title: '4k7', attributes: { Symbol: 'zwei' } }), line('DOCHEAD', '', { docType: 'DEVICE', uuid: 'dVcc' }), line('META', 'META', { title: 'Power-VCC', attributes: { 'Global Net Name': 'VCC' } }),
    line('DOCHEAD', '', { docType: 'SCH_PAGE', uuid: 'seite' }), line('META', 'META', { title: 'S', yAxisDirection: 'up' }),
    ...at('a', 'U1', 'ic', 0, 0), ...net('w1', 'RESET', -20, 10, -60, 10), ...net('w2', 'AUS', 20, 0, 60, 0), ...at('b', 'U2', 'typ', 0, 100),
    // gleiche Kondensatoren: 90° gedreht und gespiegelt – Pin 1 muss unten liegen (erst drehen, dann spiegeln)
    ...at('c', 'C1', 'zwei', 200, 0, 90, true), ...net('w3', 'OBEN', 200, 20, 200, 60), ...net('w4', 'UNTEN', 200, -20, 200, -60),
    // schräg gedreht: Die Drähte enden an den gedrehten Pins
    ...at('d', 'R3', 'zwei', 300, 0, 45), ...net('w5', 'LINKS', 300 - k, -k, 260, -k), ...net('w6', 'RECHTS', 300 + k, k, 340, k),
    // Symbol nur beim Bauteiltyp bzw. in der Namensangabe
    ...at('e', 'R4', '', 0, 200), attr('ev', 'e', 'Device', 'dZwei'), line('COMPONENT', 'f', { x: 100, y: 200, rotation: 0, isMirror: false, partId: '', attrs: { SymbolName: JSON.stringify({ name: 'zwei', uuid: 'zwei' }) } }), attr('fd', 'f', 'Designator', 'R5'),
    // Kurzschlusszeichen zwischen A und B, Versorgungsfahne mit eigenem Zeichennamen
    ...net('w7', 'A', 20, 200, 40, 200), ...at('g', '', 'kurz', 50, 200), ...net('w8', 'B', 60, 200, 80, 200), line('COMPONENT', 'h', { x: 120, y: 200, rotation: 0, isMirror: false, partId: '' }), attr('hs', 'h', 'Symbol', 'fahne'), attr('hv', 'h', 'Device', 'dVcc'),
    // Bus mit zwei Abzweigen, einer ohne Namen; dazu der Rest eines gelöschten Drahts
    line('BUS', 'bus', { busEntry: { e1: { order: 0, pointX: 400, pointY: 10 }, e2: { order: 1, pointX: 400, pointY: 30 } } }), line('LINE', 'busl', { lineGroup: 'bus', startX: 410, startY: 0, endX: 410, endY: 60 }), attr('busn', 'bus', 'NET', 'D[0:1]', { x: 410, y: 60 }),
    ...net('w9', 'D0', 400, 10, 360, 10), ...net('wa', '', 400, 30, 360, 30), line('LINE', 'rest', { lineGroup: 'gibtsnicht', startX: 0, startY: -200, endX: 50, endY: -200 })
  ].join('\n'), 'Symbole'), y = x.schematic!, n2 = buildNetlist(y), pn = (r: string) => n2.pinNet.get(r), def = (ref: string) => y.defs[y.symbols.find(q => q.ref === ref)!.def]
  ok(pn('U1:1') === 'RESET' && pn('U1:3') === 'AUS', 'verschobener Bezugspunkt der Zeichnung: Pins liegen an ihren Drähten')
  ok(def('U1').pins.every(p => p.type === 'unspecified') && def('C1').pins.every(p => p.type === 'passive') && def('U2').pins.map(p => p.type).join() === 'input,power_in,output', 'nur „IN" an allen Pins heißt „ohne Angabe", echte Pin-Arten bleiben')
  ok(def('U1').pins[0].name === '~{RST}/PA0' && def('U1').pins[1].name === '~{CS}', 'Überstrich in Pin-Namen')
  ok(pn('C1:1') === 'UNTEN' && pn('C1:2') === 'OBEN', 'gedreht und gespiegelt: Pin 1 auf der richtigen Seite')
  ok(pn('R3:1') === 'LINKS' && pn('R3:2') === 'RECHTS' && y.symbols.find(q => q.ref === 'R3')!.rot === 0 && !x.warnings.some(w => /schräg/.test(w)), 'um 45° gedrehtes Bauteil bleibt angeschlossen')
  ok(!!y.symbols.find(q => q.ref === 'R4') && !!y.symbols.find(q => q.ref === 'R5') && !x.warnings.some(w => /ohne Symbol/.test(w)), 'Symbol vom Bauteiltyp oder aus der Namensangabe')
  ok(pn('R4:2') === pn('R5:1') && !!pn('R4:2'), 'Kurzschlusszeichen verbindet seine beiden Netze')
  ok(pn('R5:2') === 'VCC', 'Versorgungsfahne: Netzname vom Bauteiltyp, nicht der Name des Zeichens')
  ok(!!y.notes?.some(t => t.text === 'Bus D[0:1]') && x.warnings.some(w => /^Schaltplan: 1 × Draht am Bus „D\[0:1\]" ohne eigenen Netznamen/.test(w)) && !x.warnings.some(w => /freie Linie/.test(w)), 'Bus als Notiz; Draht am Bus ohne Namen wird genannt, Reste gelöschter Drähte nicht')
}

console.log('Protokoll: spätere Zeile ersetzt, leere löscht')
const docs = parseDocs(project({ extraLines: [] }) + '\n' + [
  line('DOCHEAD', '', { docType: 'SCH_PAGE', uuid: 'pg2' }),
  attr('c1d', 'c1', 'Designator', 'R9'),
  JSON.stringify({ type: 'TEXT', id: 't1' }) + '||' + '|'
].join('\n'))
const pg2 = docs.find(d => d.uuid === 'pg2')!
ok(pg2.objs.find(o => o.id === 'c1d')?.d.value === 'R9' && pg2.objs.filter(o => o.id === 'c1d').length === 1, 'Zeile mit gleicher Kennung ersetzt die alte (Bezeichner R1 → R9)')
ok(!pg2.objs.some(o => o.id === 't1'), 'leere Daten löschen das Objekt')

console.log('Polung aus dem Schaltplan (Pin 1 = Anode)')
const pkgs = new Map(b.footprints.map(f => [f.ref, classify(f)]))
const built = buildCircuit(b, pkgs, {}, emptyConfig())
const led = built.circuit.elems.find(e => e.t === 'D' && e.ref === 'LED1') as { a: number; k: number } | undefined
ok(!!led && led.a === built.netNode.get('LED_A') && led.k === (built.netNode.get('GND') ?? 0), 'Simulation: Anode an Pad 1 (LED_A), Kathode an GND – nicht die Regel „Pad 1 = Kathode"')
const noSch: Board = { ...b, schematic: undefined }
const led0 = buildCircuit(noSch, pkgs, {}, emptyConfig()).circuit.elems.find(e => e.t === 'D' && e.ref === 'LED1') as { a: number; k: number } | undefined
ok(!!led0 && led0.k !== led!.k, 'ohne Schaltplan gilt weiter die Footprint-Regel (Pad 1 = Kathode) – der Schaltplan ändert das Ergebnis')
const steps = bringupChecklist(b, { cfg: emptyConfig() }).sections.flatMap(x => x.steps)
const pol = steps.find(x => x.id === 'pol:LED1')
ok(!!pol && /Kathode an Pad 2/.test(pol.expect?.text ?? '') && pol.expect?.source === 'Pinname' && !pol.expect?.estimated, `Inbetriebnahme: ${pol?.expect?.text} (${pol?.expect?.source})`)

console.log('Nur Schaltplan, Ordnerprojekt, .eprj2')
const schOnly = importEasyedaProText(project().split('\n').filter((l, i, a) => i < a.findIndex(x => x.includes('"PCB"'))).join('\n'), 'NurPlan')
ok(!!schOnly.schematic && schOnly.footprints.length === 0 && (schOnly.warnings ?? []).some(w => /nur einen Schaltplan/.test(w)), 'Projekt ohne Platine: leere Platine mit Schaltplan')
ok(schOnly.warnings.some(w => /^Schaltplan: Als „nicht bestückt" übernommen.*Add into BOM.*R2/.test(w)), 'nur Schaltplan: „nicht bestückt" aus „Add into BOM: no" wird ebenso genannt')
const tmp = mkdtempSync(join(tmpdir(), 'esch-'))
try {
  // Ordnerprojekt: .eprj3 + pcb/*.epcb2 + sch/<Plan>/<Blatt>.esch2 – der MCP liest den Ordner als Ganzes
  const all = project().split('\n'), pcbAt = all.findIndex(x => x.includes('"PCB"')), pg2At = all.findIndex(x => x.includes('"pg2"'))
  const libs = all.slice(0, all.findIndex(x => x.includes('"SCH"')))
  mkdirSync(join(tmp, 'pcb')); mkdirSync(join(tmp, 'sch', 'Plan'), { recursive: true })
  writeFileSync(join(tmp, 'Fix.eprj3'), JSON.stringify({ name: 'Fix', format: 'folder', profile: { sheets: { pg1: { title: 'Versorgung', zIndex: 1 }, pg2: { title: 'Anzeige', zIndex: 2 } } } }))
  writeFileSync(join(tmp, 'pcb', 'PCB1.epcb2'), [...libs, ...all.slice(pcbAt)].join('\n'))
  writeFileSync(join(tmp, 'sch', 'Plan', 'A.esch2'), [...libs, ...all.slice(all.findIndex(x => x.includes('"SCH"')), pg2At)].join('\n'))
  writeFileSync(join(tmp, 'sch', 'Plan', 'B.esch2'), [...libs, ...all.slice(pg2At, pcbAt)].join('\n'))
  const found = eprj3Board(join(tmp, 'Fix.eprj3'))
  const viaFolder = found ? importBoard('Fix.eprj3', found.bytes) : null
  ok(!!viaFolder?.schematic && viaFolder.footprints.length === 4 && compareSchematicBoard(viaFolder).pins.length === 0, '.eprj3 im Projektordner: Platine und alle Blätter (MCP open_project)')

  // .eprj2: SQLite mit verschlüsseltem Änderungsprotokoll (AES-128-GCM, gzip) – mit node:sqlite und node:crypto gebaut
  type Db = { exec(sql: string): void; prepare(sql: string): { run(...a: unknown[]): void }; close(): void }
  type Sqlite = { DatabaseSync: new (p: string) => Db }
  const sqlite = await import('node:sqlite').then(m => m as unknown as Sqlite, () => null)
  if (!sqlite) console.log('  (node:sqlite fehlt in dieser Node-Version – .eprj2-Test übersprungen)')
  else {
    const enc = (text: string, keyHex: string, ivHex: string) => {
      const c = createCipheriv('aes-128-gcm', Buffer.from(keyHex, 'hex'), Buffer.from(ivHex, 'hex'))
      const body = Buffer.concat([c.update(gzipSync(Buffer.from(text, 'utf-8'))), c.final()])
      return Buffer.concat([body, c.getAuthTag()]).toString('base64')
    }
    const hex = () => randomBytes(16).toString('hex')
    const branch = hex(), key = hex(), snap = hex(), h1 = hex(), h2 = hex()
    const p = join(tmp, 'Fix.eprj2')
    const db = new sqlite.DatabaseSync(p)
    db.exec(`CREATE TABLE projects (uuid TEXT, name TEXT, branch_uuid TEXT);
      CREATE TABLE project_history_${branch} (id integer NOT NULL PRIMARY KEY AUTOINCREMENT, uuid TEXT, parent TEXT, snapshot TEXT, key TEXT);
      CREATE TABLE history_data (uuid TEXT, dataStr TEXT);`)
    db.prepare('INSERT INTO projects VALUES (?, ?, ?)').run(hex(), 'Fix', branch)
    const text = project(), half = text.split('\n'), cut = half.findIndex(x => x.includes('"PCB"'))
    const ins = db.prepare(`INSERT INTO project_history_${branch} (uuid, parent, snapshot, key) VALUES (?, ?, ?, ?)`)
    const data = db.prepare('INSERT INTO history_data VALUES (?, ?)')
    // Stand 1: Vollstand (snapshot) bis vor die Platine; Stand 2: Platine in zwei Stücken (uuid-1, uuid-2)
    ins.run(h1, null, snap, key); data.run(snap, enc(half.slice(0, cut).join('\n'), key, snap))
    const pcb = half.slice(cut), mid = Math.floor(pcb.length / 2)
    ins.run(h2, h1, null, key); data.run(h2 + '-1', enc(pcb.slice(0, mid).join('\n'), key, h2)); data.run(h2 + '-2', enc(pcb.slice(mid).join('\n'), key, h2))
    db.close()
    const bytes = new Uint8Array(readFileSync(p))
    const raw = readEprj2(bytes)
    ok(raw.name === 'Fix' && raw.text.replace(/\n+/g, '\n').trim() === text.trim(), '.eprj2: Vollstand + Änderungen entschlüsselt und in Reihenfolge zusammengesetzt')
    const viaDb = importBoard('Fix.eprj2', bytes)
    ok(!!viaDb.schematic && viaDb.footprints.length === 4 && compareSchematicBoard(viaDb).pins.length === 0, '.eprj2 öffnet Platine und Schaltplan')
  }
} finally { rmSync(tmp, { recursive: true, force: true }) }

// ---------------------------------------------------------------- eigene Projekte (optional)
const dir = process.env.BOARDLAB_EASYEDA_DIR
if (!dir || !existsSync(dir)) console.log(`\nEigene EasyEDA-Projekte: ${dir ? `${dir} nicht gefunden` : 'BOARDLAB_EASYEDA_DIR nicht gesetzt'} – übersprungen`)
else {
  console.log(`\nEigene EasyEDA-Projekte in ${dir}`)
  for (const f of readdirSync(dir).filter(f => /\.(epro2|epru|eprj2|zip)$/i.test(f))) {
    try {
      const pb = importBoard(f, new Uint8Array(readFileSync(join(dir, f))))
      const lines = pb.schematic && pb.footprints.length ? compareLines(compareSchematicBoard(pb), 5) : [pb.schematic ? 'nur Schaltplan' : 'ohne Schaltplan']
      console.log(`  ${basename(f)}: ${pb.footprints.length} Bauteile, ${pb.schematic?.symbols.length ?? 0} Symbole – ${lines.join(' | ')}`)
    } catch (e) { console.log(`  ${basename(f)}: ${(e as Error).message.slice(0, 160)}`) }
  }
}

{ // Wert am Bauteil gegen Wert der Bibliothek
  const f = (own: Record<string, string>, da: Record<string, string> = {}, title = '1K5') => partFields(k => own[k] ?? '', da, { title }).value
  ok(f({ Name: '120R' }) === '120R' && f({ Name: '10µF' }, {}, 'CAP_1') === '10µF' && f({ Name: '120R' }, { Value: '1.5k' }) === '120R', 'der Wert am Bauteil gilt, nicht der des Bauteiltyps')
  ok(f({ Name: '={Value}' }, { Value: '1.5k' }) === '1.5k' && f({ Name: '={Value}' }) === '1K5' && f({ Name: 'CL10A106', Value: '10uF' }) === '10uF' && f({ Name: 'CL10A106' }, { Value: '10uF' }) === '10uF', 'Vorlagen und Teilenummern verdrängen keinen Wert')
}
console.log(failed ? `\n${failed} FEHLER` : '\nalle Prüfungen ok')
process.exit(failed ? 1 : 0)
