// Import der älteren EasyEDA-Pro-Projektdatei .epro („V2", easyeda/eproV2.ts) und die mitgelieferten Bauformen
// für „Auf die Platine" (Schematic.footprints).
//   npx tsx tests/easyedaEproV2.ts
// Die Datei hier ist klein und selbst gebaut; die Feldreihenfolge stammt aus einem echten Projekt, das einmal als
// .epro und einmal als .epro2 gespeichert und verglichen wurde (eigene Projekte gehören nicht ins Repo).
import { strToU8, zipSync } from 'fflate'
import { importBoard } from '../src/core/importBoard'
import { buildNetlist } from '../src/core/schematic/schematic'
import { syncToBoard } from '../src/core/schematic/toBoard'
import type { Footprint } from '../src/core/model'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const near = (a: number, b: number, e = 1e-3) => Math.abs(a - b) < e
const L = (...rows: unknown[][]) => rows.map(r => JSON.stringify(r)).join('\n') + '\n'
const st = ['LINESTYLE', 'st1', null, 0, null, 1, 0]

// Widerstandssymbol: Pin 1 links, Pin 2 rechts (y nach oben, Einheit 0,254 mm wie in der Datei)
const sym = L(['DOCTYPE', 'SYMBOL', '1.1'], ['HEAD', { originX: 0, originY: 0, version: '2', symbolType: 2 }], st,
  ['PART', 'RES.1', { BBOX: [-10, -4, 10, 4] }],
  ['RECT', 'e1', -10, 4, 10, -4, 0, 0, 0, 'st1', 0],
  ['PIN', 'e2', 1, null, -20, 0, 10, 0, null, 0, 0], ['ATTR', 'e3', 'e2', 'NAME', 'A', 0, 0, null, null, 0, 'st1', 0], ['ATTR', 'e4', 'e2', 'NUMBER', '1', 0, 0, null, null, 0, 'st1', 0],
  ['PIN', 'e5', 1, null, 20, 0, 10, 180, null, 0, 0], ['ATTR', 'e6', 'e5', 'NAME', 'B', 0, 0, null, null, 0, 'st1', 0], ['ATTR', 'e7', 'e5', 'NUMBER', '2', 0, 0, null, null, 0, 'st1', 0],
  ['ATTR', 'e8', '', 'Designator', 'R?', 0, 0, null, null, 0, 'st1', 0])
// Footprint (mil): zwei Pads ±30 mil, Bestückungsdruck-Linie
const foo = L(['DOCTYPE', 'FOOTPRINT', '1.8'], ['HEAD', { uuid: 'fpR', title: 'R0603' }],
  ['LAYER', 1, 'TOP', 'Top Layer', 3, '#ff0000', 1, '#7f0000', 1], ['LAYER', 3, 'TOP_SILK', 'Top Silkscreen Layer', 3, '#ffcc00', 1, '#7f6600', 1],
  ['POLY', 'e1', 0, '', 3, 6, [-50, 20, 'L', 50, 20], 0],
  ['PAD', 'e2', 0, '', 1, '1', -30, 0, 0, ['ROUND', 0.03937, 0.03937], ['RECT', 30, 40, 0], [], 0, 0, 0, 1, 0, 2, 2, 0, 0, 0],
  ['PAD', 'e3', 0, '', 1, '2', 30, 0, 0, ['ROUND', 0.03937, 0.03937], ['RECT', 30, 40, 0], [], 0, 0, 0, 1, 0, 2, 2, 0, 0, 0])
// Blatt: R1 waagrecht bei (100|100), R2 um 90° gedreht bei (200|200) → Pins bei (200|180) und (200|220).
// Draht w1 R1.2 → R2.1 mit sichtbarem Netznamen MID; Draht w2 an R1.1 mit ausgeblendetem (abgeleitetem) Namen GND;
// R2 Pin 2 „nicht angeschlossen" (Eltern-Kennung Bauteil + Pin ohne Trenner).
const comp = (id: string, x: number, y: number, rot: number, ref: string) => [
  ['COMPONENT', id, 'RES.1', x, y, rot, 0, {}, 0],
  ['ATTR', id + 'a', id, 'Designator', ref, 0, 1, null, null, 0, 'st1', 0],
  ['ATTR', id + 'b', id, 'Symbol', 'symR', 0, 0, null, null, 0, 'st1', 0],
  ['ATTR', id + 'c', id, 'Device', 'devR', 0, 0, null, null, 0, 'st1', 0],
  ['ATTR', id + 'd', id, 'Footprint', null, 0, 0, null, null, 0, 'st1', 0]
]
const sheet = L(['DOCTYPE', 'SCH', '1.1'], ['HEAD', { originX: 0, originY: 0, version: '2' }], st,
  ...comp('e10', 100, 100, 0, 'R1'), ...comp('e20', 200, 200, 90, 'R2'),
  ['WIRE', 'w1', [[120, 100, 200, 100, 200, 180]], 'st1', 0], ['ATTR', 'e30', 'w1', 'NET', 'MID', 0, 1, 150, 100, 0, 'st1', 0],
  ['WIRE', 'w2', [[80, 100, 60, 100]], 'st1', 0], ['ATTR', 'e31', 'w2', 'NET', 'GND', 0, 0, 70, 100, 0, 'st1', 0],
  ['ATTR', 'e32', 'e20e5', 'NO_CONNECT', 'yes', 0, 0, 200, 220, 0, 'st1', 0])
const project = {
  config: { title: 'Testprojekt' }, boards: { S1: { schematic: 'sch1', pcb: '' } },
  devices: { devR: { uuid: 'devR', title: 'RC0603', attributes: { Symbol: 'symR', Footprint: 'fpR', 'Supplier Part': 'C25804', Value: '10k' } } },
  symbols: { symR: { uuid: 'symR', title: 'RES', docType: 2 } }, footprints: { fpR: { uuid: 'fpR', title: 'R0603' } },
  schematics: { sch1: { name: 'S1', sheets: [{ uuid: 'x', id: 1, name: 'Versorgung' }] } }, pcbs: {}
}
const zip = zipSync({ 'project.json': strToU8(JSON.stringify(project)), 'SYMBOL/symR.esym': strToU8(sym), 'FOOTPRINT/fpR.efoo': strToU8(foo), 'SHEET/sch1/1.esch': strToU8(sheet), 'PCB/': new Uint8Array(0) })

console.log('.epro (V2) öffnen')
const b = importBoard('Testprojekt.epro', zip)
const s = b.schematic!
ok(!!s && s.symbols.length === 2, 'Schaltplan mit 2 Bauteilen')
const r1 = s.symbols.find(y => y.ref === 'R1'), r2 = s.symbols.find(y => y.ref === 'R2')
ok(r1?.value === '10k' && r1?.props?.LCSC === 'C25804', 'Wert und LCSC-Nummer vom Bauteiltyp')
ok(r1?.footprint === 'EasyEDA:R0603', 'Footprint-Name aus der Projektdatei')
const def = s.defs[r1!.def]
ok(def?.pins.length === 2 && def.pins.some(p => p.num === '1' && p.name === 'A') && def.shapes.some(x => x.t === 'rect'), 'Symbol mit Pins (Nummer, Name) und Körper')
ok(s.sheets?.[0]?.name === 'Versorgung', 'Blattname aus project.json')
const nl = buildNetlist(s)
const mid = nl.nets.find(n => n.name === 'MID')
ok(!!mid && mid.pins.map(p => p.ref + '.' + p.num).sort().join(' ') === 'R1.2 R2.1', 'Netz MID verbindet R1.2 mit dem gedrehten R2.1 (y nach oben, Drehsinn)')
ok(s.labels.length === 1 && s.labels[0].text === 'MID', 'ausgeblendeter abgeleiteter Netzname erzeugt keine Beschriftung')
ok(s.nc.length === 1, '„nicht angeschlossen" an R2 Pin 2 übernommen')
ok(!nl.issues.some(i => /R2 Pin 2/.test(i.text)), 'R2 Pin 2 gilt nicht als vergessen')
ok(b.footprints.length === 0 && (b.warnings ?? []).some(w => /nur einen Schaltplan/.test(w)), 'Platine leer, Hinweis „nur Schaltplan"')

console.log('Mitgelieferte Bauform')
const fp = s.footprints?.['EasyEDA:R0603'] as Footprint | undefined
ok(!!fp && fp.pads.length === 2, 'Footprint aus der Datei am Schaltplan abgelegt')
const p1 = fp?.pads.find(p => p.num === '1')
ok(!!p1 && near(p1.at.x, -30 * 0.0254) && near(p1.size.x, 30 * 0.0254) && near(p1.size.y, 40 * 0.0254) && p1.type === 'smd', 'Pad 1: Lage und Größe in mm, SMD (Mini-Bohrung der Datei ignoriert)')
ok(!!fp && fp.localGraphics.some(g => g.layer === 'F.SilkS'), 'Bestückungsdruck übernommen')

console.log('Auf die Platine')
const r = syncToBoard(b, nl, new Map(Object.entries(s.footprints ?? {})))
ok(r.placed.length === 2 && r.missing.length === 0, 'beide Bauteile mit der mitgelieferten Bauform gesetzt')
const net = (ref: string, n: string) => { const f = r.board.footprints.find(x => x.ref === ref); const pad = f?.pads.find(p => p.num === n); return pad ? r.board.nets[pad.net] : undefined }
ok(net('R1', '2') === 'MID' && net('R2', '1') === 'MID', 'Pads tragen das Netz aus dem Schaltplan')

console.log('Platine im V2-Format')
const zip2 = zipSync({ 'project.json': strToU8(JSON.stringify(project)), 'SYMBOL/symR.esym': strToU8(sym), 'FOOTPRINT/fpR.efoo': strToU8(foo), 'SHEET/sch1/1.esch': strToU8(sheet), 'PCB/p1.epcb': strToU8(L(['DOCTYPE', 'PCB', '1.8'], ...Array.from({ length: 20 }, (_, i) => ['LAYER', i + 1, 'X', 'Lage', 3, '#000', 1, '#000', 1]))) })
const b2 = importBoard('Testprojekt.epro', zip2)
ok(!!b2.schematic && (b2.warnings ?? []).some(w => /\.epro2/.test(w) && /Platine/.test(w)), 'Platine noch nicht gelesen – ehrlicher Hinweis, Schaltplan trotzdem da')

if (failed) { console.log(`\n${failed} Fehler`); process.exit(1) }
console.log('\nalle Prüfungen bestanden')
