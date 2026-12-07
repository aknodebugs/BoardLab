// EasyEDA-Standard-Import prüfen:  npx tsx tests/easyeda-std.ts [Dateien .json/.zip ...]
import { readFileSync } from 'node:fs'
import { basename, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { importBoard } from '../src/core/importBoard'
import { checkLayout } from '../src/core/edit/copper'
import { runDrc } from '../src/core/drc'
import { saveProject } from '../src/core/edit/project'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const near = (a: number, b: number, e = 1e-3) => Math.abs(a - b) < e
const enc = (o: unknown) => new TextEncoder().encode(JSON.stringify(o))
const here = dirname(fileURLToPath(import.meta.url))
const U = 0.254

const rectPad = (x: number, y: number, layer: number, net: string, num: string) =>
  `PAD~RECT~${x}~${y}~3.2~3.4~${layer}~${net}~${num}~0~${x - 1.6} ${y - 1.7} ${x + 1.6} ${y - 1.7} ${x + 1.6} ${y + 1.7} ${x - 1.6} ${y + 1.7}~0~gge${x}~0~~Y~0`
const lib = (x: number, y: number, rot: number, layer: number, attrs: string, subs: string[]) => [`LIB~${x}~${y}~${attrs}~${rot}~~gge${x}${y}~${layer}~uuid~0~0~yes~~`, ...subs].join('#@$')

console.log('Kleine Platine (EasyEDA Standard)')
const doc = {
  head: { docType: '3', editorVersion: '6.5.40', x: 4000, y: 3000 },
  canvas: 'CA~1000~1000~#000000~yes~#FFFFFF~10~1000~1000~line~0.5~mm~1~45~visible~0.5~4000~3000~0~yes',
  shape: [
    'TRACK~1~10~~4000 3000 4190 3000~gge1~0',
    'ARC~1~10~~M 4190 3000 A 10 10 0 0 1 4200 3010~~gge2~0',
    'TRACK~1~10~~4200 3010 4200 3100 4000 3100 4000 3000~gge3~0',
    lib(4050, 3050, 0, 1, 'package`R0603`BOM_Supplier Part`C25804`BOM_Manufacturer Part`0603WAF1002T5E`', [
      rectPad(4047, 3050, 1, 'VCC', '1'), rectPad(4053, 3050, 1, 'N1', '2'),
      'TRACK~0.6~3~~4044 3047 4056 3047~gge10~0', 'TEXT~P~4044~3045~0.6~0~0~3~~4.5~R1~M 0 0~~gge11~~0', 'TEXT~N~4044~3058~0.6~0~0~3~~4.5~10k~M 0 0~none~gge12~~0',
      'SOLIDREGION~99~~M 4046 3048.5 L 4054 3048.5 L 4054 3051.5 L 4046 3051.5 Z~solid~gge13~~~~0'
    ]),
    lib(4100, 3050, 90, 1, 'package`R0603`BOM_Supplier Part`C25804`', [
      'PAD~RECT~4100~3047~3.2~3.4~1~N1~1~0~4098.3 3048.6 4098.3 3045.4 4101.7 3045.4 4101.7 3048.6~90~gge20~0~~Y~0',
      'PAD~RECT~4100~3053~3.2~3.4~1~GND~2~0~4098.3 3054.6 4098.3 3051.4 4101.7 3051.4 4101.7 3054.6~90~gge21~0~~Y~0',
      'TEXT~P~4104~3050~0.6~0~0~3~~4.5~R2~M 0 0~~gge22~~0'
    ]),
    lib(4150, 3050, 0, 2, 'package`C0603`BOM_Supplier Part`C14663`', [
      rectPad(4147, 3050, 2, 'GND', '1'), rectPad(4153, 3050, 2, 'VCC', '2'), 'TEXT~P~4144~3045~0.6~0~1~4~~4.5~C1~M 0 0~~gge32~~0'
    ]),
    lib(4020, 3050, 0, 1, 'package`HDR-1x1`', ['PAD~ELLIPSE~4020~3050~6~6~11~VCC~1~1.8~~0~gge40~0~~Y~0', 'TEXT~P~4016~3044~0.6~0~0~3~~4.5~J1~M 0 0~~gge41~~0']),
    'TRACK~1~1~VCC~4020 3050 4047 3050~gge50~0',
    'TRACK~1~1~N1~4053 3050 4100 3050 4100 3047~gge51~0',
    'TRACK~1~1~GND~4100 3053 4120 3053~gge52~0',
    'TRACK~1~2~GND~4120 3053 4147 3053 4147 3050~gge53~0',
    'VIA~4120~3053~2.4~GND~0.6~gge54~0',
    'HOLE~4010~3010~3~gge55~0',
    'TEXT~L~4020~3090~0.6~0~0~3~~6~Hallo~M 0 0~~gge56~~0',
    'COPPERAREA~1~2~GND~M 4002 3002 L 4198 3002 L 4198 3098 L 4002 3098 Z~1~solid~gge57~spoke~none~[]~0',
    'SOLIDREGION~2~~M 4170 3080 L 4190 3080 L 4190 3095 L 4170 3095 Z~cutout~gge58~~~~0',
    'DIMENSION~12~M 0 0~gge59~0'
  ],
  layers: ['1~TopLayer~#FF0000~true~true~true~', '2~BottomLayer~#0000FF~true~false~true~'],
  DRCRULE: { Default: { trackWidth: 1, clearance: 0.6, viaHoleDiameter: 2.4, viaHoleD: 1.2 } }
}
const b = importBoard('Klein.json', enc(doc))
ok(b.source === 'easyeda' && b.name === 'Klein', 'als EasyEDA-Platine erkannt')
ok(near(b.bbox.maxX - b.bbox.minX, 200 * U) && near(b.bbox.maxY - b.bbox.minY, 100 * U), `Umriss 50,8 × 25,4 mm (ist ${(b.bbox.maxX - b.bbox.minX).toFixed(2)} × ${(b.bbox.maxY - b.bbox.minY).toFixed(2)})`)
ok(b.outline.length === 1 && b.outline[0].length > 6, `Umriss mit runder Ecke geschlossen (${b.outline[0].length} Ecken)`)
const fp = (r: string) => b.footprints.find(f => f.ref === r)!
ok(['R1', 'R2', 'C1', 'J1'].every(r => !!fp(r)) && b.footprints.length === 5, `4 Bauteile und 1 freie Bohrung (${b.footprints.length})`)
ok(fp('R1').props.LCSC === 'C25804' && fp('R1').props.MPN === '0603WAF1002T5E' && fp('R1').lib === 'EasyEDA:R0603' && fp('R1').value === '10k', 'LCSC-Nummer, Herstellerteil, Bauform und Wert')
ok(fp('R1').texts.length === 1 && fp('R1').texts[0].text === 'R1', 'ausgeblendeter Text bleibt aus')
ok(near(fp('R1').pads[0].local.x, -3 * U) && near(fp('R1').pads[0].size.x, 3.2 * U) && fp('R1').pads[0].rot === 0, 'Pad lokal und Größe')
ok(fp('R2').rot === 90 && fp('R2').pads[0].rot === 90 && near(fp('R2').pads[0].local.x, 3 * U) && near(fp('R2').pads[0].local.y, 0) && near(fp('R2').pads[0].size.x, 3.2 * U), 'gedrehtes Bauteil: Pad-Drehung aus den Ecken, lokale Lage zurückgerechnet')
ok(fp('C1').side === 'bottom' && fp('C1').pads[0].layers[0] === 'B.Cu' && near(fp('C1').pads[0].local.x, 3 * U), 'Bauteil unten: Lage B.Cu, lokal gespiegelt')
ok(fp('J1').tht && near(fp('J1').pads[0].drill!.d, 3.6 * U) && fp('J1').pads[0].shape === 'circle', 'Durchsteck-Pad mit Bohrung')
ok(fp('R1').localGraphics.some(g => g.layer === 'F.Fab' && g.shape.t === 'poly'), 'Bauteilkörper als Umriss (für die Gehäuseerkennung)')
ok(b.nets.length === 4 && b.tracks.length === 6 && b.vias.length === 1 && near(b.vias[0].d, 2.4 * U) && near(b.vias[0].drill, 1.2 * U), `Netze, Leiterbahnen, Via (${b.nets.length - 1}/${b.tracks.length}/${b.vias.length})`)
ok(b.texts.length === 1 && b.texts[0].text === 'Hallo' && b.texts[0].layer === 'F.SilkS', 'freier Text')
ok(b.pours?.length === 1 && near(b.pours[0].clearance, U) && b.zones.some(z => z.pour === 0 && z.layer === 'B.Cu' && z.polys.length > 0), 'Kupferfläche übernommen und gefüllt')
ok(b.pourCutouts?.length === 1 && b.pourCutouts[0].layer === 'B.Cu', 'Aussparung in der Kupferfläche')
ok(!!b.rules && near(b.rules.clearance, 0.152) && near(b.rules.trackWidth, 0.254) && near(b.rules.viaDia, 0.61) && near(b.rules.viaDrill, 0.305), 'Regeln aus der Datei')
ok(b.warnings.some(w => /Bemaßung/.test(w)) && b.warnings.some(w => /Unterseite/.test(w)), 'Hinweise: ' + b.warnings.join(' | '))
const chk = checkLayout(b)
ok(chk.clashes.filter(c => c.short).length === 0 && chk.airwires.length === 1 && b.nets[chk.airwires[0].net] === 'VCC', `keine Kurzschlüsse, genau die eine offene VCC-Verbindung (${chk.airwires.length})`)
const drc = runDrc(b)
ok(drc.violations.filter(v => v.kind === 'short').length === 0, 'DRC ohne Kurzschluss: ' + drc.violations.filter(v => v.severity === 'error').map(v => v.kind).join(','))
ok(importBoard('Klein.boardlab', new TextEncoder().encode(saveProject(b))).footprints.length === 5, 'BoardLab-Projekt wird nicht mit EasyEDA verwechselt')

console.log('Footprint aus echten EasyEDA-Daten als Bauteil')
{
  const j = JSON.parse(readFileSync(resolve(here, 'fixtures/easyeda-C6186.json'), 'utf8')), r = j.result ?? j, d = r.packageDetail.dataStr
  const one = importBoard('SOT.json', enc({ head: { docType: '3' }, shape: [lib(d.head.x, d.head.y, 0, 1, 'package`SOT-223`BOM_Supplier Part`C6186`', d.shape)] }))
  const f = one.footprints[0]
  ok(one.footprints.length === 1 && f.pads.length === 4 && f.props.LCSC === 'C6186', 'SOT-223: 4 Pads')
  const tab = f.pads.find(p => p.num === '4')!
  const ext = (p: typeof tab) => { const a = p.rot * Math.PI / 180; return { x: Math.abs(Math.cos(a)) * p.size.x + Math.abs(Math.sin(a)) * p.size.y, y: Math.abs(Math.sin(a)) * p.size.x + Math.abs(Math.cos(a)) * p.size.y } }
  ok(near(ext(tab).x, 9.2126 * U, 0.01) && near(ext(tab).y, 14.1732 * U, 0.01), `Kühlfahne ${ext(tab).x.toFixed(2)} × ${ext(tab).y.toFixed(2)} mm`)
  ok(/umriss/i.test(one.warnings.join(' ')), 'fehlender Umriss wird gemeldet')
}

console.log('Abweisen')
const fails = (o: unknown, re: RegExp) => { try { importBoard('x.json', enc(o)); return false } catch (e) { return re.test((e as Error).message) } }
ok(fails({ head: { docType: '1' }, shape: [] }, /Schaltplan/), 'Schaltplan wird erklärt abgewiesen')
ok(fails({ head: { docType: '3' }, shape: [] }, /leer/), 'leere Platine')

for (const file of process.argv.slice(2)) {
  try {
    const x = importBoard(basename(file), new Uint8Array(readFileSync(file))), c = checkLayout(x), d = runDrc(x)
    console.log(`${basename(file)}: ${(x.bbox.maxX - x.bbox.minX).toFixed(1)} × ${(x.bbox.maxY - x.bbox.minY).toFixed(1)} mm, ${x.footprints.length} Bauteile, ${x.footprints.reduce((s, f) => s + f.pads.length, 0)} Pads, ${x.nets.length - 1} Netze, ${x.tracks.length} Leiterbahnen, ${x.vias.length} Vias, offen ${c.airwires.length}, Kurzschlüsse ${c.clashes.filter(k => k.short).length}, DRC-Fehler ${d.violations.filter(v => v.severity === 'error').length}`)
    for (const w of x.warnings) console.log('   Hinweis: ' + w)
  } catch (e) { ok(false, `${basename(file)}: ${(e as Error).message}`) }
}
console.log(failed ? `\n${failed} FEHLER` : '\nEasyEDA Standard: alles in Ordnung')
process.exit(failed ? 1 : 0)
