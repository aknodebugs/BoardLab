// EasyEDA-Pro-Import prüfen:  npx tsx tests/easyeda.ts [Projektdateien .epro2/.epru/.zip ...]
import { importNotes } from '../src/core/import/notes'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { strToU8, zipSync } from 'fflate'
import { eprj3Board } from '../src/mcp/eprj3'
import { basename, join } from 'node:path'
import { BOARD_EXTENSIONS, importBoard } from '../src/core/importBoard'
import { importEasyedaProText, pathLoops } from '../src/core/easyeda/importPro'
import { checkLayout } from '../src/core/edit/copper'
import { classify } from '../src/core/packages'
import { runDrc } from '../src/core/drc'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const near = (a: number, b: number, e = 1e-3) => Math.abs(a - b) < e
const line = (type: string, id: string, d: unknown) => JSON.stringify({ type, id }) + '||' + JSON.stringify(d) + '|'

console.log('Pfade')
const rect = pathLoops(['R', 100, -100, 400, 200, 0, 0])[0]
ok(rect.closed && rect.pts.length === 4 && near(rect.pts[0].x, 2.54) && near(rect.pts[0].y, 2.54) && near(rect.pts[2].x, 12.7) && near(rect.pts[2].y, 7.62), 'Rechteck: mil → mm, y nach unten')
const arc = pathLoops([0, -100, 'ARC', 180, 0, 100, 'L', 0, -100])[0]
ok(arc.closed && Math.max(...arc.pts.map(p => p.x)) > 2.5 && Math.min(...arc.pts.map(p => p.x)) > -0.01, 'Bogen gegen den Uhrzeigersinn wölbt sich zur richtigen Seite')
ok(pathLoops([['CIRCLE', 0, 0, 100]])[0].pts.length >= 24 && pathLoops([['CIRCLE', 0, 0, 100]])[0].pts.every(p => near(Math.hypot(p.x, p.y), 2.54)) && pathLoops([0, 0, 'L', 100, 0, 100, 100]).length === 1 && !pathLoops([0, 0, 'L', 100, 0, 100, 100])[0].closed, 'Kreis und offener Linienzug')

console.log('Kleine Platine')
const text = [
  line('DOCHEAD', '', { docType: 'FOOTPRINT', uuid: 'fp1' }),
  line('PAD', 'e1', { layerId: 1, num: '1', centerX: -30, centerY: 0, padAngle: 0, hole: null, defaultPad: { padType: 'RECT', width: 30, height: 40, radius: 0 } }),
  line('PAD', 'e2', { layerId: 1, num: '2', centerX: 30, centerY: 0, padAngle: 0, hole: null, defaultPad: { padType: 'RECT', width: 30, height: 40, radius: 0 } }),
  line('POLY', 'e3', { layerId: 3, width: 6, path: [-50, 30, 'L', 50, 30] }),
  line('ATTR', 'e4', { parentId: '', key: 'Footprint', value: 'R0603' }),
  line('DOCHEAD', '', { docType: 'FOOTPRINT', uuid: 'fp2' }),
  line('PAD', 'e1', { layerId: 12, num: '1', centerX: 0, centerY: 50, padAngle: 0, hole: { holeType: 'ROUND', width: 40, height: 40 }, defaultPad: { padType: 'ELLIPSE', width: 70, height: 70 } }),
  line('PAD', 'e2', { layerId: 12, num: '2', centerX: 0, centerY: -50, padAngle: 0, hole: { holeType: 'SLOT', width: 30, height: 60 }, defaultPad: { padType: 'OVAL', width: 60, height: 90 } }),
  line('DOCHEAD', '', { docType: 'DEVICE', uuid: 'dev1' }),
  line('META', 'META', { title: '10k', attributes: { 'Supplier Part': 'C25804', 'Manufacturer Part': '0603WAF1002T5E', 'Add into BOM': 'yes' } }),
  line('DOCHEAD', '', { docType: 'PCB', uuid: 'pcb1' }),
  line('LAYER', '["LAYER",1]', { layerId: 1, layerType: 'TOP', use: true }),
  line('LAYER', '["LAYER",2]', { layerId: 2, layerType: 'BOTTOM', use: true }),
  line('LAYER', '["LAYER",3]', { layerId: 3, layerType: 'TOP_SILK', use: true }),
  line('LAYER', '["LAYER",11]', { layerId: 11, layerType: 'OUTLINE', use: true }),
  line('LAYER', '["LAYER",12]', { layerId: 12, layerType: 'MULTI', use: true }),
  line('LAYER', '["LAYER",15]', { layerId: 15, layerType: 'SIGNAL', use: false }),
  line('NET', '["NET","VCC"]', { netType: null }),
  line('RULE', '["RULE","TRACK","t"]', { ruleState: 'DEFAULT', ruleContext: { track: { content: [{ layerId: 1, stroDef: 10 }] } } }),
  line('RULE', '["RULE","SAFE","s"]', { ruleState: 'DEFAULT', ruleContext: { safeSpacing: [{ layerId: 1, content: [[8]] }] } }),
  line('RULE', '["RULE","RADIUS","v"]', { ruleState: 'DEFAULT', ruleContext: { defRadius: 12, defInner: 6 } }),
  line('POLY', 'o1', { layerId: 11, width: 10, path: ['R', 0, 0, 1000, 500, 0, 0], netName: '' }),
  line('FILL', 'o2', { layerId: 12, path: [['CIRCLE', 900, -400, 50]], netName: '' }),
  line('COMPONENT', 'c1', { layerId: 1, x: 300, y: -250, angle: 90 }),
  line('ATTR', 'c1a', { parentId: 'c1', key: 'Footprint', value: 'fp1' }),
  line('ATTR', 'c1b', { parentId: 'c1', key: 'Designator', value: 'R1', valueVisible: true, x: 320, y: -200, layerId: 3, fontSize: 45, strokeWidth: 6 }),
  line('ATTR', 'c1c', { parentId: 'c1', key: 'Device', value: 'dev1' }),
  line('PAD_NET', '["PAD_NET","c1","1","e1"]', { padNet: 'VCC' }),
  line('PAD_NET', '["PAD_NET","c1","2","e2"]', { padNet: 'OUT' }),
  JSON.stringify({ type: 'PAD_NET', id: '["PAD_NET","c1","2","e9"]' }) + '|||',
  line('COMPONENT', 'c2', { layerId: 1, x: 700, y: -250, angle: 0, locked: true }),
  line('ATTR', 'c2a', { parentId: 'c2', key: 'Footprint', value: 'fp2' }),
  line('ATTR', 'c2b', { parentId: 'c2', key: 'Designator', value: 'J1' }),
  line('PAD_NET', '["PAD_NET","c2","1","e1"]', { padNet: 'OUT' }),
  line('LINE', 'l1', { layerId: 1, netName: 'OUT', startX: 300, startY: -280, endX: 700, endY: -200, width: 10 }),
  line('LINE', 'l2', { layerId: 3, netName: '', startX: 0, startY: 0, endX: 100, endY: 0, width: 6 }),
  line('VIA', 'v1', { netName: 'VCC', centerX: 500, centerY: -100, holeDiameter: 12, viaDiameter: 24 }),
  line('STRING', 's1', { layerId: 3, x: 100, y: -450, text: 'Rev A', fontSize: 60, strokeWidth: 6, angle: 0 }),
  // am Bauteil aus der Stückliste genommen (EasyEDA: Attribut am platzierten Bauteil), der Bauteiltyp selbst steht drin
  line('COMPONENT', 'c3', { layerId: 1, x: 800, y: -400, angle: 0, attrs: { 'Add into BOM': 'no' } }),
  line('ATTR', 'c3a', { parentId: 'c3', key: 'Footprint', value: 'fp1' }),
  line('ATTR', 'c3b', { parentId: 'c3', key: 'Designator', value: 'R2' }),
  line('ATTR', 'c3c', { parentId: 'c3', key: 'Device', value: 'dev1' })
].join('\n')
const b = importEasyedaProText(text, 'Klein')
ok(b.source === 'easyeda' && b.copperLayers.join() === 'F.Cu,B.Cu' && b.nets.includes('VCC') && b.nets.includes('OUT'), 'zwei Kupferlagen (ungenutzte Innenlage ausgelassen), Netze gelesen')
ok(near(b.bbox.maxX - b.bbox.minX, 25.4) && near(b.bbox.maxY - b.bbox.minY, 12.7) && b.outline.length === 2, 'Umriss 25,4 × 12,7 mm mit einem Ausschnitt')
const r1 = b.footprints[0], j1 = b.footprints[1]
ok(!r1.locked && j1.locked === true, 'in EasyEDA gesperrtes Bauteil bleibt festgesetzt')
ok(r1.ref === 'R1' && r1.lib === 'EasyEDA:R0603' && r1.value === '10k' && r1.props.LCSC === 'C25804' && r1.props.MPN === '0603WAF1002T5E', 'Bauteil mit Bezeichner, Footprint, Wert und LCSC-Nummer')
// 90° gegen den Uhrzeigersinn: Pad 1 (links vom Ursprung) liegt danach unterhalb (am Bildschirm), Pad 2 oberhalb
ok(near(r1.pads[0].at.x, 7.62) && near(r1.pads[0].at.y, 6.35 + 0.762) && near(r1.pads[1].at.y, 6.35 - 0.762) && r1.pads[0].rot === 90, 'Drehung des Bauteils dreht Pad-Lage und Pad selbst')
ok(b.nets[r1.pads[0].net] === 'VCC' && b.nets[r1.pads[1].net] === 'OUT' && b.nets[j1.pads[0].net] === 'OUT' && j1.pads[1].net === 0, 'Pad-Netze zugeordnet, gelöschter Eintrag übergangen')
ok(j1.tht && j1.pads[0].type === 'thru' && near(j1.pads[0].drill!.d, 1.016) && j1.pads[1].shape === 'oval' && near(j1.pads[1].drill!.d, 0.762) && near(j1.pads[1].drill!.w!, 1.524) && j1.pads[0].layers.includes('B.Cu'), 'bedrahtete Pads mit Bohrung und Langloch')
ok(b.tracks.length === 1 && b.tracks[0].layer === 'F.Cu' && near(b.tracks[0].w, 0.254) && b.nets[b.tracks[0].net] === 'OUT' && b.vias.length === 1 && near(b.vias[0].d, 0.6096) && near(b.vias[0].drill, 0.3048), 'Leiterbahn und Via')
ok(b.graphics.some(g => g.layer === 'F.SilkS') && r1.graphics.some(g => g.layer === 'F.SilkS') && b.texts.some(t => t.text === 'Rev A') && r1.texts.some(t => t.text === 'R1'), 'Bestückungsdruck: Linien, Text und Bezeichner')
// EasyEDA-Kontur mit Pin-1-Punkt liegt schief: Körper nach den Namensmaßen, mittig über den Pads, mit Beinen (Gull-Wing)
{
  const pad = (n: number, x: number, y: number) => ({ ...r1.pads[0], num: String(n), local: { x, y }, at: { x, y }, rot: 0, size: { x: 1.0, y: 0.6 } })
  const sot: typeof r1 = { ...r1, ref: 'U3', lib: 'EasyEDA:SOT-23-6_L2.9-W1.6-P0.95-LS2.8-BR', value: 'BQ21040DBVR', rot: 0,
    pads: [pad(1, -1.3, -0.95), pad(2, -1.3, 0), pad(3, -1.3, 0.95), pad(4, 1.3, 0.95), pad(5, 1.3, 0), pad(6, 1.3, -0.95)],
    localGraphics: [{ layer: 'F.Fab', shape: { t: 'poly', pts: [{ x: -0.8, y: -1.45 }, { x: 0.8, y: -1.45 }, { x: 0.8, y: 1.45 }, { x: -0.8, y: 1.45 }], w: 0.1, fill: false } },
      { layer: 'F.Fab', shape: { t: 'circle', c: { x: -1.9, y: -1.45 }, r: 0.3, w: 0.1, fill: true } }] }
  const k = classify(sot)
  ok(k.kind === 'gullwing' && near(k.cx, 0) && near(k.cy, 0) && near(k.l, 1.6) && near(k.w, 2.9), `SOT-23-6 aus EasyEDA: Körper 1,6 × 2,9 mittig mit Beinen (${k.kind}, Mitte ${k.cx.toFixed(2)}/${k.cy.toFixed(2)})`)
}
const r2 = b.footprints.find(f => f.ref === 'R2')
ok(!!r2 && r2.excludeFromBom && r2.dnp && !r1.dnp && !r1.excludeFromBom, '„Add into BOM: no" am platzierten Bauteil: nicht in der Stückliste und nicht bestückt (auch nicht in 3D)')
{ const n = importNotes(b.warnings).filter(x => /„nicht bestückt" übernommen/.test(x.text)); ok(n.length === 1 && n[0].level === 'beachten' && /Add into BOM.*R2/.test(n[0].text), 'diese Annahme steht mit Grund unter „Bitte beachten"') }
ok(!!b.rules && near(b.rules!.trackWidth, 0.254) && near(b.rules!.clearance, 0.2032) && near(b.rules!.viaDia, 0.61, 0.01) && near(b.rules!.viaDrill, 0.305, 0.01), 'Regeln aus der Datei (Breite, Abstand, Via)')
let msg = ''; try { importEasyedaProText(line('DOCHEAD', '', { docType: 'SCH_PAGE', uuid: 'x' }), 'x') } catch (e) { msg = (e as Error).message }
ok(/keine Platine/.test(msg), 'Projekt ohne Platine wird verständlich abgelehnt')
msg = ''; try { importBoard('x.eprj', new TextEncoder().encode('SQLite format 3\0....')) } catch (e) { msg = (e as Error).message }
ok(/Arbeitsdatei von EasyEDA Pro/.test(msg), 'Datenbankdatei (.eprj) wird erklärt statt mit Formatfehler abgewiesen')
// .eprj3 von EasyEDA Pro 3: nur eine JSON-Projektbeschreibung („format": „folder"), Daten liegen im Projektordner
const manifest = JSON.stringify({ name: 'Testprojekt', owner_uuid: 'x', cbb_project: 0, boards: [], format: 'folder',
  profile: { boards: { b1: { uuid: 'b1', title: 'Haupt' } }, schematics: {}, sheets: {}, pcbs: { p1: { uuid: 'p1', title: 'PCB1', board: 'b1' } } } }, null, 2)
msg = ''; try { importBoard('x.eprj3', new TextEncoder().encode(manifest)) } catch (e) { msg = (e as Error).message }
ok(/Projektbeschreibung eines EasyEDA-Pro-Projekts/.test(msg) && /Testprojekt/.test(msg) && /PCB1/.test(msg) && /\.epcb2/.test(msg), 'Projektbeschreibung (.eprj3) wird erkannt und erklärt')
// Ordnerprojekt: .epcb2 direkt, als Zip und über die .eprj3 im Projektordner
const viaEpcb = importBoard('PCB1.epcb2', new TextEncoder().encode(text))
ok(viaEpcb.footprints.length > 0 && viaEpcb.name === 'PCB1', '.epcb2 wird wie eine .epru gelesen')
const zipped = zipSync({ 'Testprojekt/Testprojekt.eprj3': strToU8(manifest), 'Testprojekt/pcb/PCB1.epcb2': strToU8(text), 'Testprojekt/sch/S/S.esch2': strToU8('') })
const viaZip = importBoard('Ordner.zip', zipped)
ok(viaZip.footprints.length === viaEpcb.footprints.length && viaZip.name === 'Testprojekt', 'Projektordner als Zip: Platine aus pcb/, Name aus der .eprj3')
const tmp = mkdtempSync(join(tmpdir(), 'eprj3-')); mkdirSync(join(tmp, 'pcb'))
writeFileSync(join(tmp, 'Testprojekt.eprj3'), manifest); writeFileSync(join(tmp, 'pcb', 'PCB1.epcb2'), text)
const found = eprj3Board(join(tmp, 'Testprojekt.eprj3'))
ok(!!found && importBoard('Testprojekt.eprj3', found.bytes).footprints.length === viaEpcb.footprints.length, '.eprj3 im Projektordner: Platine wird aus pcb/ gelesen')
ok(found!.bytes.length > text.length && eprj3Board(join(tmp, 'Testprojekt.eprj3'), 1)!.bytes.length < text.length, 'zum Lesen nur zusammengefasst, zum Sichern gepackt')
ok(eprj3Board(join(tmp, 'pcb', 'PCB1.epcb2')) === null, 'andere Dateien werden nicht umgeleitet')
rmSync(tmp, { recursive: true, force: true })
ok(BOARD_EXTENSIONS.includes('eprj3'), '.eprj3 ist als Dateityp eingetragen')

for (const file of process.argv.slice(2)) {
  console.log(basename(file))
  try {
    const t0 = Date.now(), x = importBoard(basename(file), new Uint8Array(readFileSync(file))), c = checkLayout(x), d = runDrc(x)
    console.log(`  ${x.footprints.length} Bauteile, ${x.footprints.reduce((s, f) => s + f.pads.length, 0)} Pads, ${x.nets.length - 1} Netze, ${x.tracks.length} Leiterbahnen, ${x.vias.length} Vias, ${x.zones.length} Flächen, ${(x.bbox.maxX - x.bbox.minX).toFixed(1)} × ${(x.bbox.maxY - x.bbox.minY).toFixed(1)} mm, ${Date.now() - t0} ms`)
    console.log(`  offene Verbindungen ${c.airwires.length}, Kurzschlüsse ${c.clashes.filter(k => k.short).length}, DRC ${d.errors} Fehler / ${d.warnings} Hinweise`)
    for (const w of x.warnings) console.log('  Hinweis: ' + w)
    ok(x.footprints.length > 0 && x.footprints.every(f => f.pads.every(p => Number.isFinite(p.at.x) && Number.isFinite(p.at.y) && p.size.x > 0 && p.size.y > 0)), 'Bauteile und Pads plausibel')
    const withNet = x.footprints.flatMap(f => f.pads).filter(p => p.net > 0).length
    ok(withNet > 0 && c.clashes.filter(k => k.short).length === 0, `${withNet} Pads mit Netz, keine Kurzschlüsse zwischen Leiterbahnen und fremden Pads`)
  } catch (e) { console.log('  ' + (e as Error).message) }
}
console.log(failed ? `\n${failed} FEHLER` : '\nalle Prüfungen bestanden')
process.exit(failed ? 1 : 0)
