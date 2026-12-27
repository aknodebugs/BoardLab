// Import der älteren EasyEDA-Pro-Projektdatei .epro („V2", easyeda/eproV2.ts) mit Schaltplan und Platine, dieselben
// Dokumente aus der alten Datenbank .eprj und die mitgelieferten Bauformen für „Auf die Platine" (Schematic.footprints).
//   npx tsx tests/easyedaEproV2.ts
// Die Datei hier ist klein und selbst gebaut; die Feldreihenfolge stammt aus einem echten Projekt, das einmal als
// .epro und einmal als .epro2 gespeichert und verglichen wurde (eigene Projekte gehören nicht ins Repo).
import { docsOfV2 } from '../src/core/easyeda/eproV2'
import { readEprj2 } from '../src/core/easyeda/eprj2'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { gzipSync } from 'node:zlib'
import { join } from 'node:path'
import { strToU8, zipSync } from 'fflate'
import { importBoard } from '../src/core/importBoard'
import { checkLayout } from '../src/core/edit/copper'
import { polyArea } from '../src/core/geom'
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
const MIL = 0.0254
const fpc = (id: string, ref: string, x: number, y: number, rot: number, layer: number) => [
  ['COMPONENT', id, 0, layer, x, y, rot, { Name: '' }, 0],
  ['ATTR', id + 'a', 0, id, layer === 2 ? 4 : 3, x, y + 40, 'Designator', ref, 0, 1, 'default', 45, 6, 0, 0, 3, 0, 0, 0, 0, 0], ['ATTR', id + 'b', 0, id, 3, null, null, 'Footprint', 'fpR', 0, 0, 'default', 45, 6, 0, 0, 3, 0, 0, 0, 0, 0], ['ATTR', id + 'c', 0, id, 3, null, null, 'Device', 'devR', 0, 0, 'default', 45, 6, 0, 0, 3, 0, 0, 0, 0, 0]]
const pcb = L(['DOCTYPE', 'PCB', '1.8'], ['HEAD', { editorVersion: '2.2.42.2' }], ['CANVAS', 0, 0, 'mil', 5, 5, 5, 5, 1, 1, 2, 0, 5],
  ...([[1, 'TOP', 3], [2, 'BOTTOM', 3], [3, 'TOP_SILK', 3], [4, 'BOT_SILK', 3], [11, 'OUTLINE', 3], [12, 'MULTI', 3], [13, 'DOCUMENT', 1], [15, 'SIGNAL', 3], [16, 'SIGNAL', 0]] as [number, string, number][]).map(([id, t, use]) => ['LAYER', id, t, t, use, '#ff0000', 1, '#7f0000', 1]),
  ['LAYER_PHYS', 5, '', 0.394, 3.3, 0.02, 1], ['LAYER_PHYS', 1, null, 1.378, null, null, 1], ['LAYER_PHYS', 101, 'PP', 30, 4.5, 0, 1], ['LAYER_PHYS', 15, null, 0.6, null, null, 1], ['LAYER_PHYS', 102, 'FR4', 28, 4.5, 0, 1], ['LAYER_PHYS', 2, null, 1.378, null, null, 1],
  ['NET', '', null, null, 1, null, 0, null], ['NET', 'VCC', null, null, 1, null, 0, null], ['NET', 'D+', null, null, 1, 'USB', 1, null], ['NET', 'D-', null, null, 1, 'USB', 0, null],
  ['RULE', '1', 'Abstand', 1, ['mm', [[8], [6, 6], [6, 6, 6], [6, 6, 6, 6], [6, 6, 6, 6, 6], [6, 6, 6, 6, 6, 6], [6, 6, 6, 6, 6, 6, 6], [6, 6, 6, 6, 6, 6, 6, 6], [12, 12, 12, 12, 12, 12, 12, 12], [7, 7, 7, 7, 7, 7, 7, 7, 7]]]],
  ['RULE', '3', 'Breite', 1, ['mm', 6, 10, 100]], ['RULE', '3', 'Last', 0, ['mm', 20, 40, 200]], ['RULE', '5', 'Via', 1, ['mm', 10, 12, 200, 5, 6, 120]], ['RULE', '7', 'Kupfer', 1, ['mm', 11, 13, '0', 9, 14, 90, 0, '1', 10, 10, 90]], ['RULE', '9', 'Lack', 1, ['mm', 3, 3, -1000, -1000, 2, 2]],
  ['RULE_SELECTOR', ['NET', 'VCC'], 4, { 3: 'Last' }],
  ['POLY', 'e1', 0, '', 11, 10, [0, 0, 'L', 2000, 0, 2000, 900, 'ARC', 90, 1900, 1000, 'L', 0, 1000, 0, 0], 0],
  ...fpc('c1', 'R1', 300, 500, 0, 1), ...fpc('c2', 'R2', 900, 500, 90, 2), ['PAD_NET', 'c1', '1', 'VCC', 'e2'], ['PAD_NET', 'c1', '2', 'GND', 'e3'], ['PAD_NET', 'c2', '1', 'VCC', 'e2'], ['PAD_NET', 'c2', '2', 'GND', 'e3'],
  ['LINE', 'l1', 0, 'VCC', 1, 270, 500, 270, 300, 10, 0], ['LINE', 'l2', 0, 'VCC', 1, 270, 300, 900, 300, 10, 0], ['VIA', 'v1', 0, 'VCC', '', 900, 300, 12, 24, 0, null, null, 0], ['LINE', 'l3', 0, 'VCC', 2, 900, 300, 900, 470, 10, 0], ['ARC', 'a1', 0, 'GND', 15, 1500, 500, 1600, 600, 90, 10, 0],
  ['FILL', 'f1', 0, '', 12, 1, 0, [['CIRCLE', 1800, 200, 60]], 0], ['FILL', 'f2', 0, 'GND', 1, 1, 0, [[1200, 100, 'L', 1300, 100, 1300, 200, 1200, 200, 1200, 100]], 0],
  ['POUR', 'g1', 0, 'GND', 2, 0.2, 'Masse', 2, [['R', 50, 950, 1900, 900, 0, 0]], ['SOLID', 8], 0, 0], ['REGION', 'r1', 0, 2, 1, [7], [['R', 1000, 900, 100, 100, 0, 0]], 0], ['TEARDROP', 't1', 'VCC', 1, [900, 312, 'L', 850, 305, 850, 295, 900, 288, 900, 312], 0],
  ['IMAGE', 'i1', 0, 3, 1400, 900, 100, 50, 0, 0, [[0, 0, 'L', 10, 0, 10, 5, 0, 5, 0, 0]], 0], ['STRING', 's1', 0, 3, 1400, 700, 'Hallo', 'Eigen', 40, 8, 0, 0, 3, 0, 0, 0, 0, 0], ['DIMENSION', 'd1', 'LENGTH', 13, 'mm', 6, 1, 1, [0, 0, 0, -200, 2000, -200, 2000, 0], 0], ['ATTR', 'd1', 0, 'd1', 13, 950, -190, '', 2000, 0, 1, 'default', 100, 6, 0, 0, 3, 0, 0, 0, 0, 0],
  ['PAD', 'p1', 0, 'GND', 12, 'P1', 1700, 800, 0, ['ROUND', 40, 40], ['ELLIPSE', 80, 80], [], 0, 0, 0, 1, 0, null, null, null, null, 0])
const poured = L(['DOCTYPE', 'POURED', '1.1'], ['POURED', 'x1', 'g1', 0, true, [[6, 6, 'L', 194, 6, 194, 94, 6, 94, 6, 6], [80, 20, 'L', 100, 20, 100, 60, 80, 60, 80, 20]]], ['POURED', 'x2', 'g1', 2, false, [[100, 50, 'L', 110, 50]]])
const fonts = L(['DOCTYPE', 'FONT', '1.7'], ['FONT', 'Hallo', 'Eigen', 4, 10, false, false, false, 0, 40, 40, [[0, 0, 'L', 4, 0, 4, 4, 0, 4, 0, 0]]])
const withPcb = { ...project, boards: { S1: { schematic: 'sch1', pcb: 'p1' } }, pcbs: { p1: 'Haupt' } }
const zip2 = zipSync({ 'project.json': strToU8(JSON.stringify(withPcb)), 'SYMBOL/symR.esym': strToU8(sym), 'FOOTPRINT/fpR.efoo': strToU8(foo), 'SHEET/sch1/1.esch': strToU8(sheet), 'PCB/p1.epcb': strToU8(pcb), 'POUR/p1_0.ecop': strToU8(poured), 'FONT/p1_0.efon': strToU8(fonts) })
const zipCut = zipSync({ 'project.json': strToU8(JSON.stringify(withPcb)), 'SYMBOL/symR.esym': strToU8(sym), 'FOOTPRINT/fpR.efoo': strToU8(foo), 'SHEET/sch1/1.esch': strToU8(sheet), 'PCB/p1.epcb': strToU8(pcb.trimEnd().slice(0, -8)), 'POUR/p1_0.ecop': strToU8(poured), 'FONT/p1_0.efon': strToU8(fonts) })
ok(importBoard('x.epro', zipCut).warnings.some(w => /^1 Zeile\(n\) der Datei sind beschädigt/.test(w)) && !importBoard('x.epro', zip2).warnings.some(w => /beschädigt/.test(w)), 'halb kopierte Platine im alten Format wird gemeldet')
type Bd = ReturnType<typeof importBoard>
const area = (z: { polys: { x: number; y: number }[][]; holes?: { x: number; y: number }[][][] }) => z.polys.reduce((n, q, i) => n + Math.abs(polyArea(q)) - (z.holes?.[i] ?? []).reduce((m, h) => m + Math.abs(polyArea(h)), 0), 0) / MIL ** 2
const check = (x: Bd, from: string) => {
  console.log(`  – ${from}`)
  const f = (r: string) => x.footprints.find(q => q.ref === r)!, net = (q: { net: number }) => x.nets[q.net]
  ok(x.copperLayers.join() === 'F.Cu,In1.Cu,B.Cu' && x.outline.length === 2 && near(x.bbox.maxX - x.bbox.minX, 2000 * MIL) && x.outline[0].length > 8, 'Umriss mit Bogen und Ausschnitt, nur benutzte Innenlagen')
  ok(f('R1').props.LCSC === 'C25804' && net(f('R1').pads[0]) === 'VCC' && f('R2').side === 'bottom' && near(f('R2').pads[0].at.y, -470 * MIL) && net(f('R2').pads[1]) === 'GND', 'Bauteile oben und unten mit Netzen')
  ok(x.tracks.length === 4 && x.tracks.some(t => t.layer === 'In1.Cu' && !!t.m && net(t) === 'GND') && x.vias.length === 1 && near(x.vias[0].drill, 12 * MIL), 'Leiterbahnen, Bogen auf der Innenlage, Via')
  const c = checkLayout(x), g = x.zones.find(z => z.pour === 0)!
  ok(c.clashes.filter(k => k.short).length === 0 && !c.airwires.some(a => x.nets[a.net] === 'VCC'), 'Leiterbahnen treffen ihre Pads, VCC ist verbunden')
  // Zahlen der Füllung in 10 mil. EasyEDA zieht den Rand mit einem 8-mil-Stift nach: außen 4 mil mehr, Löcher 4 mil enger; dazu der Steg
  ok(x.zones.filter(z => z.pour === 0).length === 1 && Math.abs(area(g) - (1888 * 888 - 192 * 392)) < 300 && area(g) > 1888 * 888 - 192 * 392, `gespeicherte Füllung mit Loch, Randstift und Steg (${Math.round(area(g))} Quadrat-mil)`)
  const p = x.pours![0]
  ok(near(p.clearance, 11 * MIL) && near(p.edgeClearance, 13 * MIL) && p.connect === 'solid' && p.connectSmd === 'relief' && near(p.thermalGap, 9 * MIL) && near(p.spokeWidth, 14 * MIL) && near(p.minWidth, 8 * MIL), 'Regeln der Fläche: Abstände, SMD über Stege, Durchsteckpads voll')
  ok(near(x.rules!.clearance, 8 * MIL) && near(x.rules!.trackWidth, 6 * MIL) && near(x.rules!.edge, 12 * MIL) && x.rules!.classes!.some(k => k.name === 'Last' && k.nets.join() === 'VCC' && near(k.trackWidth!, 20 * MIL)) && x.rules!.diffPairs?.[0].p === 'D+' && near(x.maskExpansion!, 3 * MIL, 1e-2), 'Entwurfsregeln, Netzklasse, Differenzpaar, Lötstopp')
  ok(near(x.copperThickness['In1.Cu'], 0.6 * MIL, 1e-4) && x.thickness === 1.6, 'Lagenaufbau')
  ok(x.pourCutouts?.length === 1 && x.pourCutouts[0].bans!.join() === 'pour' && x.zones.some(z => z.tear) && x.zones.some(z => z.layer === 'F.Cu' && !z.tear && Math.abs(area(z) - 10000) < 1), 'Sperrbereich, Teardrop, Kupferfüllung')
  ok(x.graphics.some(q => q.layer === 'F.SilkS' && q.shape.t === 'poly' && q.shape.fill) && x.texts.some(t => t.text === 'Hallo' && t.glyphs?.face === 'Eigen') && x.texts.some(t => t.text === '50.8mm' && t.layer === 'Dwgs.User'), 'Bild, Text mit eigener Schrift, Bemaßung')
  ok(f('P1').lib === 'EasyEDA:SolderPad' && net(f('P1').pads[0]) === 'GND' && !!x.schematic && !x.warnings.some(w => /noch nicht|nicht übernommen/.test(w)), 'freies Pad; Schaltplan dabei: ' + x.warnings.join(' | ').slice(0, 160))
}
const b2 = importBoard('Testprojekt.epro', zip2)
check(b2, 'aus der .epro')

// dieselben Dokumente aus der alten Datenbank (.eprj), gebaut mit node:sqlite
type Db = { exec(sql: string): void; prepare(sql: string): { run(...a: unknown[]): void }; close(): void }
const sqlite = await import('node:sqlite').then(m => m as unknown as { DatabaseSync: new (p: string) => Db }, () => null)
if (!sqlite) console.log('  (node:sqlite fehlt in dieser Node-Version – .eprj-Test übersprungen)')
else {
  const tmp = mkdtempSync(join(tmpdir(), 'eprj-')), file = join(tmp, 'Alt.eprj')
  try {
    const db = new sqlite.DatabaseSync(file)
    db.exec(`CREATE TABLE projects (uuid TEXT PRIMARY KEY, name TEXT, boards TEXT DEFAULT ('[],{}'));
      CREATE TABLE documents (uuid TEXT, title TEXT, display_title TEXT, docType INTEGER, dataStr TEXT, sheet_id INTEGER, schematic_uuid TEXT);
      CREATE TABLE components (uuid TEXT, title TEXT, display_title TEXT, docType INTEGER, dataStr TEXT);
      CREATE TABLE devices (uuid TEXT, title TEXT, display_title TEXT); CREATE TABLE attributes (key TEXT, value TEXT, device_uuid TEXT);
      CREATE TABLE schematics (uuid TEXT, name TEXT, display_name TEXT); CREATE TABLE coppers (path TEXT, dataStr TEXT); CREATE TABLE texts (path TEXT, dataStr TEXT);`)
    const put = (t: string, ...v: unknown[]) => db.prepare(`INSERT INTO ${t} VALUES (${v.map(() => '?').join()})`).run(...v)
    put('projects', 'u', 'Alt', JSON.stringify([{ sch: 'sch1', name: 'S1', pcb: 'p1' }]))
    put('documents', 'sh1', 'versorgung', 'Versorgung', 1, sheet, 1, 'sch1'); put('documents', 'p1', 'haupt', 'Haupt', 3, pcb, 1, ''); put('documents', 'pn', 'panel', 'Frontplatte', 26, pcb, 1, '')
    put('components', 'symR', 'res', 'RES', 2, sym); put('components', 'fpR', 'r0603', 'R0603', 4, foo); put('devices', 'devR', 'rc0603', 'RC0603')
    for (const [k, v] of Object.entries(project.devices.devR.attributes)) put('attributes', k, v, 'devR')
    put('schematics', 'sch1', 's1', 'S1'); put('coppers', 'p1_0', poured); put('texts', 'p1_0', fonts)
    db.close()
    const x = importBoard('Alt.eprj', new Uint8Array(readFileSync(file)))
    check(x, 'aus der .eprj')
    // Zwei Beiwerke, jedes für sich unter der Grenze, zusammen über 600 MB: 0,6 MB Datei dürfen den Speicher nicht füllen
    const big = 'base64' + gzipSync(Buffer.alloc(310e6, 0x20)).toString('base64'), more = new sqlite.DatabaseSync(file); more.prepare('INSERT INTO coppers VALUES (?, ?)').run('p1_1', big); more.prepare('INSERT INTO coppers VALUES (?, ?)').run('p1_2', big); more.close()
    let why = ''; try { readEprj2(new Uint8Array(readFileSync(file))) } catch (e) { why = (e as Error).message }
    ok(/ausgepackt zu groß/.test(why), `ausgepackte Größe zählt über alle Zeilen der Datenbank (${why || 'angenommen'})`)
    ok(x.schematic!.symbols.length === 2 && x.footprints.length === b2.footprints.length && x.graphics.length === b2.graphics.length, 'Datenbank und Archiv ergeben dieselbe Platine; die Frontplatte zählt nicht als Platine')
  } finally { rmSync(tmp, { recursive: true, force: true }) }
}

{
  // Schriftstil des alten Formats: Größe und Bezugspunkt (senkrecht 0 oben … 2 unten, waagerecht 0 links … 2 rechts)
  const text = [['DOCTYPE', 'SCH', '1.1'], ['FONTSTYLE', 'st1', null, null, null, 24, 0, 0, 0, null, 0, 2], ['FONTSTYLE', 'st2', null, null, null, null, null, null, null, null, null, null], ['TEXT', 'e1', 10, 20, 0, 'a', 'st1', 0], ['TEXT', 'e2', 10, 20, 0, 'b', 'st2', 0]].map(r => JSON.stringify(r)).join('\n')
  const l = docsOfV2({ title: '', devices: [], symbols: [], footprints: [], schematics: [], sheets: [{ uuid: 's', schematic: 'x', title: '', order: 1, text }], pcbs: [], boards: [] })[0].objs.filter(o => o.type === 'TEXT').map(o => `${o.d.fontSize}/${o.d.align}`)
  ok(l.join() === '24/RIGHT_TOP,undefined/undefined', `Schriftgröße und Ausrichtung freier Texte (${l.join()})`)
}

{
  // Bus im alten Format: ein Linienzug wie beim Draht. Ein Draht daran ohne eigenen Namen hätte hier keine Verbindung und wird genannt
  const text = sheet + L(['BUS', 'b1', [[300, 0, 300, 100]], 'st1', 0], ['ATTR', 'e90', 'b1', 'NET', 'D[0:1]', 0, 1, 300, 110, 0, 'st1', 0], ['WIRE', 'w9', [[300, 50, 340, 50]], 'st1', 0], ['BUSENTRY', 'n1', 300, 60, 310, 70])
  const w = importBoard('T.epro', zipSync({ 'project.json': strToU8(JSON.stringify(project)), 'SYMBOL/symR.esym': strToU8(sym), 'FOOTPRINT/fpR.efoo': strToU8(foo), 'SHEET/sch1/1.esch': strToU8(text), 'PCB/': new Uint8Array(0) })).warnings
  ok(w.some(x => /Draht am Bus „D\[0:1\]" ohne eigenen Netznamen/.test(x)) && w.some(x => /Busanschluss/.test(x)), `Bus des alten Formats: ${w.filter(x => /Bus/.test(x)).join(' | ')}`)
}

if (failed) { console.log(`\n${failed} Fehler`); process.exit(1) }
console.log('\nalle Prüfungen bestanden')
