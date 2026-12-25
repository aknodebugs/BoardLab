// EasyEDA-Standard-Import prüfen:  npx tsx tests/easyeda-std.ts [Dateien .json/.zip ...]
import { readFileSync } from 'node:fs'
import { basename, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { importBoard } from '../src/core/importBoard'
import { checkLayout } from '../src/core/edit/copper'
import { INNER_CU } from '../src/core/edit/layers'
import { textStrokes } from '../src/core/export/strokeFont'
import { padOutline, polyArea, rotate } from '../src/core/geom'
import type { Board, TextItem, Vec2 } from '../src/core/model'
import { importEasyedaStdText, listEasyedaBoards } from '../src/core/easyeda/importStd'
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
ok(fp('C1').side === 'bottom' && fp('C1').pads[0].layers[0] === 'B.Cu' && fp('C1').rot === 180 && near(fp('C1').pads[0].local.x, 3 * U), 'Bauteil unten: Lage B.Cu, Drehung um 180° versetzt')
ok(fp('J1').tht && near(fp('J1').pads[0].drill!.d, 3.6 * U) && fp('J1').pads[0].shape === 'circle', 'Durchsteck-Pad mit Bohrung')
ok(fp('R1').localGraphics.some(g => g.layer === 'F.Fab' && g.shape.t === 'poly'), 'Bauteilkörper als Umriss (für die Gehäuseerkennung)')
ok(b.nets.length === 4 && b.tracks.length === 6 && b.vias.length === 1 && near(b.vias[0].d, 2.4 * U) && near(b.vias[0].drill, 1.2 * U), `Netze, Leiterbahnen, Via (${b.nets.length - 1}/${b.tracks.length}/${b.vias.length})`)
ok(b.texts.length === 1 && b.texts[0].text === 'Hallo' && b.texts[0].layer === 'F.SilkS', 'freier Text')
ok(b.pours?.length === 1 && near(b.pours[0].clearance, U) && b.zones.some(z => z.pour === 0 && z.layer === 'B.Cu' && z.polys.length > 0), 'Kupferfläche übernommen und gefüllt')
ok(b.pourCutouts?.length === 1 && b.pourCutouts[0].layer === 'B.Cu', 'Aussparung in der Kupferfläche')
ok(!!b.rules && near(b.rules.clearance, 0.152) && near(b.rules.trackWidth, 0.254) && near(b.rules.viaDia, 0.61) && near(b.rules.viaDrill, 0.305), 'Regeln aus der Datei')
ok(b.warnings.some(w => /Dicke und Kupfer stehen nicht/.test(w)) && b.warnings.some(w => /nicht gefüllt/.test(w)) && !b.warnings.some(w => /nicht übernommen/.test(w)), 'Hinweise: ' + b.warnings.join(' | '))
const chk = checkLayout(b)
ok(chk.clashes.filter(c => c.short).length === 0 && chk.airwires.length === 1 && b.nets[chk.airwires[0].net] === 'VCC', `keine Kurzschlüsse, genau die eine offene VCC-Verbindung (${chk.airwires.length})`)
const drc = runDrc(b)
ok(drc.violations.filter(v => v.kind === 'short').length === 0, 'DRC ohne Kurzschluss: ' + drc.violations.filter(v => v.severity === 'error').map(v => v.kind).join(','))
ok(importBoard('Klein.boardlab', new TextEncoder().encode(saveProject(b))).footprints.length === 5, 'BoardLab-Projekt wird nicht mit EasyEDA verwechselt')

/** Platine 50 × 30 mm mit den angegebenen Zeichenelementen */
const EDGE = 'TRACK~1~10~~0 0 200 0 200 120 0 120 0 0~e~0'
const std = (shape: string[], more: Record<string, unknown> = {}): Board => importBoard('T.json', enc({ head: { docType: '3' }, shape: [EDGE, ...shape], ...more }))
const pad = (kind: string, x: number, y: number, w: number, h: number, o: { layer?: number; net?: string; num?: string; r?: number; pts?: string; rot?: number; len?: number; slot?: string; plated?: string; paste?: string; mask?: string; hole?: string } = {}) =>
  ['PAD', kind, x, y, w, h, o.layer ?? 1, o.net ?? '', o.num ?? '1', o.r ?? 0, o.pts ?? '', o.rot ?? 0, `p${x}_${y}`, o.len ?? 0, o.slot ?? '', o.plated ?? 'Y', 0, o.paste ?? '', o.mask ?? '0.2', o.hole ?? ''].join('~')

console.log('Unterseite: gleiche Bauform, alle vier Drehungen')
{
  // Bibliothek von oben gesehen (10 mil): Pin 1 und 2 links, Pin 3 rechts. Unten speichert EasyEDA sie links/rechts gespiegelt und dann gedreht
  const form: [string, number, number][] = [['1', -10, -8], ['2', -10, 8], ['3', 12, 0]], bad: string[] = []
  for (const th of [0, 90, 180, 270]) {
    const at = { x: 100, y: 60 }, pads = form.map(([n, x, y]) => { const q = rotate({ x: -x, y }, th); return pad('RECT', at.x + q.x, at.y + q.y, 6, 3, { layer: 2, num: n, rot: th }) })
    const f = std([lib(at.x, at.y, th, 2, 'package`SOT`', pads)]).footprints[0]
    for (const [n, x, y] of form) { const q = f.pads.find(k => k.num === n)!, r = rotate(q.local, f.rot); if (f.side !== 'bottom' || !near(q.local.x, x * U) || !near(q.local.y, -y * U) || !near(f.at.x + r.x, q.at.x) || !near(f.at.y + r.y, q.at.y) || !q.layers.includes('B.Cu')) bad.push(`${th}°/${n}`) }
  }
  ok(!bad.length, `Pads liegen im Bauteilsystem wie in der Bibliothek, an der x-Achse gespiegelt ${bad.join(' ')}`)
}

console.log('Pads: freie Form, Ellipse, Langloch, Öffnungen')
{
  const b2 = std([lib(100, 60, 90, 1, 'package`X`', [
    pad('POLYGON', 0, 0, 0, 0, { num: '1', pts: '90 50 110 50 110 56 96 56 96 70 90 70' }), pad('ELLIPSE', 120, 60, 10, 6, { num: '2' }),
    pad('OVAL', 140, 60, 8, 14, { num: '3', layer: 11, r: 2, len: 9, slot: '140 57.5 140 62.5' }), pad('ELLIPSE', 150, 60, 8, 8, { num: '4', layer: 11, r: 2, len: 4 }),
    pad('RECT', 160, 60, 6, 4, { num: '5', mask: '-393.7008', paste: '-393.7008' }), pad('RECT', 160, 70, 6, 4, { num: '6', mask: '1', paste: '-0.4' }), pad('ELLIPSE', 170, 60, 8, 8, { num: '7', layer: 11, r: 2, plated: 'N' }),
    pad('RECT', 180, 60, 10, 6, { num: '8', layer: 11, r: 1.5, hole: '182,60' }), 'VIA~120~60~2~~0.6~v~0'
  ])]), p = (n: string) => b2.footprints[0].pads.find(q => q.num === n)!
  const out = padOutline(p('1')), area = Math.abs(polyArea(out)) / U / U, want = 20 * 6 + 6 * 14
  ok(p('1').shape === 'custom' && near(area, want, 0.01) && near(Math.min(...out.map(q => q.x)), 90 * U) && near(Math.max(...out.map(q => q.y)), 70 * U), `freie Form (L) genau nach Umriss, trotz gedrehtem Bauteil: ${area.toFixed(1)} statt Hüllrechteck 400 Flächeneinheiten`)
  ok(p('2').shape === 'custom' && near(Math.abs(polyArea(padOutline(p('2')))), Math.PI * 5 * 3 * U * U, 0.03), 'Ellipse mit ungleichen Achsen bleibt eine')
  ok(near(p('3').drill!.d, 4 * U) && near(p('3').drill!.w!, 9 * U) && p('4').drill!.w === undefined, 'Langloch nach Länge und Fräsweg; Länge gleich Durchmesser ist ein Rundloch')
  ok(p('5').layers.join() === 'F.Cu' && near(p('6').maskGrow!, U) && near(p('6').pasteMargin!, -0.4 * U) && p('2').maskGrow === undefined, 'Lötstopp und Paste: keine Öffnung, eigener Rand, sonst die Vorgabe')
  ok(p('7').type === 'np_thru' && !p('7').layers.some(l => l.endsWith('.Cu')), 'nicht durchkontaktiert: kein Kupfer')
  ok(near(p('8').drill!.off!.x, 2 * U) && near(p('8').drill!.off!.y, 0), 'versetzte Bohrung')
  ok(b2.vias.length === 0 && b2.footprints[0].pads.filter(q => q.num === '2').length === 2, 'Via im Pad gehört zum Bauteil und wandert mit')
  const f2 = std([pad('ELLIPSE', 20, 20, 8, 8, { layer: 11, r: 2, net: 'A' }), pad('RECT', 40, 20, 8, 8, { net: 'B' }), 'HOLE~60~20~6~h~0']).footprints
  ok(f2.map(f => f.ref).join() === 'PAD1,PAD2,MH1' && near(f2[2].pads[0].drill!.d, 12 * U) && f2.every(f => f.excludeFromBom), 'freie Pads und Löcher bekommen Bezeichner; HOLE nennt den halben Durchmesser')
}

console.log('Texte nach dem gespeicherten Strichzug')
{
  const path = (t: TextItem) => textStrokes(t).lines.map(l => l.map((p, i) => `${i ? 'L' : 'M'} ${(p.x / U).toFixed(4)} ${(p.y / U).toFixed(4)}`).join(' ')).join(' '), bad: string[] = []
  const box = (l: Vec2[]) => [Math.min(...l.map(p => p.x)), Math.max(...l.map(p => p.x)), Math.min(...l.map(p => p.y)), Math.max(...l.map(p => p.y))]
  for (const [text, rot, mirror, ws] of [['Hallo', 0, false, 1], ['GND', 90, false, 1.1], ['VCC 5V', 270, false, 0.9], ['(Rev) A4', 180, false, 1], ['J1 pqg', 0, true, 1], ['K9', 90, true, 1.2]] as [string, number, boolean, number][]) {
    const t: TextItem = { layer: mirror ? 'B.SilkS' : 'F.SilkS', text, at: { x: 25, y: 15 }, rot, size: 1.5 * 21 / 22, thickness: 0.15, mirror, justify: 'left', vAlign: 'bottom', wscale: ws }
    // Der Anker der Datei liegt bewusst daneben: maßgeblich ist der Strichzug
    const r = std([`TEXT~L~${25 / U + 1}~${15 / U - 1}~${0.15 / U}~${rot}~${mirror ? 1 : 0}~${mirror ? 4 : 3}~~${1.5 / U}~${text}~${path(t)}~~id~~0`]).texts[0]
    const a = box(textStrokes(t).lines.flat()), c = box(textStrokes(r).lines.flat())
    if (r.rot !== rot || r.mirror !== mirror || a.some((v, i) => Math.abs(v - c[i]) > 0.02)) bad.push(`${text}: ${a.map(v => v.toFixed(2))} / ${c.map(v => v.toFixed(2))}`)
  }
  ok(!bad.length, `Lage, Breite, Drehung und Spiegelung ${bad.join(' | ')}`)
  const two: TextItem = { layer: 'F.SilkS', text: 'OBEN\nUNTEN', at: { x: 25, y: 15 }, rot: 0, size: 1.5 * 21 / 22, thickness: 0.15, mirror: false, justify: 'left', vAlign: 'bottom', wscale: 1, pitch: 2.3 }
  const m = std([`TEXT~L~${25 / U}~${15 / U}~0.6~0~0~3~~${1.5 / U}~OBEN\\nUNTEN~${path(two)}~~id~~0`]).texts[0]
  ok(m.text === 'OBEN\nUNTEN' && near(m.pitch!, 2.3, 0.02) && near(m.at.y, 15, 0.02), 'mehrzeiliger Text: „\\n" wird Zeilenumbruch, Zeilenabstand aus dem Strichzug')
  const g = std([`TEXT~L~100~60~0.6~0~0~3~~8~O~M 100 60 L 106 60 L 106 52 L 100 52 Z M 102 58 L 104 58 L 104 54 L 102 54 Z~~id~NotoSans~0`]).texts[0], ga = g.glyphs!.polys.reduce((n, q) => n + Math.abs(polyArea(q)), 0) * g.size * g.size / U / U
  ok(g.glyphs?.face === 'NotoSans' && near(ga, 48 - 8, 0.1), 'andere Schriftart: gefüllte Umrisse mit Loch, der Text bleibt Text')
  ok(!std(['TEXT~L~100~60~0.6~0~0~3~~8~weg~M 100 60 L 106 60~none~id~~0']).texts.length, 'ausgeblendeter Text bleibt aus')
}

console.log('Kupferflächen: gespeicherte Füllung, Abstände, Sperren')
{
  const area = 'M 10 10 L 90 10 L 90 90 L 10 90 Z', fill = JSON.stringify([['M 12 12 L 88 12 L 88 88 L 12 88 Z M 30 30 L 60 30 L 60 60 L 30 60 Z']])
  const b3 = std([`COPPERAREA~1~1~GND~${area}~1.5~solid~a~direct~yes~${fill}~0~Flaeche~2~1~1~3~yes~0`, `COPPERAREA~1~2~GND~${area}~1.5~solid~b~spoke~none~[]~0~~1~1~1~~~2`, `COPPERAREA~1~1~X~${area}~1.5~none~c~spoke~none~~0`, `COPPERAREA~1~2~GND~M 110 10 L 190 10 L 190 90 L 110 90 Z~1.5~grid~d~spoke~none~~0`,
    pad('ELLIPSE', 50, 80, 8, 8, { layer: 11, r: 2, net: 'GND' }), 'SOLIDREGION~2~~M 40 40 L 60 40 L 60 60 L 40 60 Z~cutout~s1~~~~0', 'SOLIDREGION~11~~M 150 40 L 170 40 L 170 60 L 150 60 Z~npth~s2~~~~0', 'SOLIDREGION~1~S$77~M 120 100 L 130 100 L 130 110 L 120 110 Z M 123 103 L 127 103 L 127 107 L 123 107 Z~solid~s3~~~~0'])
  const [p0, p1] = b3.pours!, z0 = b3.zones.find(z => z.pour === 0)!, net = (z: { polys: Vec2[][]; holes?: Vec2[][][] }) => z.polys.reduce((n, q, i) => n + Math.abs(polyArea(q)) - (z.holes?.[i] ?? []).reduce((m, h) => m + Math.abs(polyArea(h)), 0), 0) / U / U
  ok(b3.pours!.length === 3 && near(p0.clearance, 1.5 * U) && near(p0.edgeClearance, 3 * U) && p0.connect === 'solid' && !p0.removeIslands && p1.connect === 'relief' && near(p1.spokeWidth, 2 * U) && near(p1.thermalGap, 1.5 * U) && p1.removeIslands, 'Abstand, Kantenabstand, Anschluss, Stegbreite und Inseln aus der Datei')
  ok(near(net(z0), 76 * 76 - 900, 0.5) && b3.zones.filter(z => z.pour === 0).length === 1, 'gespeicherte Füllung gilt unverändert, mit Loch')
  ok(b3.zones.some(z => z.pour === 1) && b3.warnings.some(w => /^2 von 3 Kupferfläche/.test(w)), 'fehlende Füllung wird gegossen und genannt')
  ok(p1.priority > p0.priority && b3.warnings.some(w => /nicht gefüllt" und sind weggelassen/.test(w)) && b3.warnings.some(w => /Gitter/.test(w)), 'Reihenfolge; „nicht gefüllt" und Gitter werden genannt')
  ok(b3.pourCutouts!.length === 1 && b3.pourCutouts![0].bans!.join() === 'pour' && b3.outline.length === 2, 'Aussparung sperrt nur gegossenes Kupfer, „npth" ist eine Ausfräsung')
  const s3 = b3.zones.find(z => z.layer === 'F.Cu' && z.pour === undefined)!
  ok(s3.net === 0 && near(net(s3), 100 - 16, 0.1) && !b3.nets.some(n => n.startsWith('S$')), 'Vollfläche mit Loch; „S$77" ist eine Gruppe und kein Netz')
}

console.log('Innenlagen, Kreise, Bilder, Bemaßung')
{
  const node = (a: Record<string, unknown>, kids: unknown[] = []) => 'SVGNODE~' + JSON.stringify({ gId: 'g', nodeName: 'g', nodeType: 1, layerid: a.layerid, attrs: a, childNodes: kids })
  const b4 = std(['TRACK~1~21~SIG~10 10 40 10~t1~0', 'PLANEZONE~22~GND~solid~z#@$p1~M 5 5 L 195 5 L 195 115 L 5 115 Z M 20 20 L 60 20 L 60 60 L 20 60 Z', pad('ELLIPSE', 100, 60, 8, 8, { layer: 11, r: 2, net: 'GND' }), 'CIRCLE~30~90~10~1~1~c1~0~SIG~~', 'CIRCLE~60~90~10~1~3~c2~0~~~', 'RECT~80~80~20~10~3~r1~0~0~~~~', 'RECT~110~80~20~10~3~r2~0~1~none~~~',
    node({ layerid: '4' }, [{ nodeName: 'path', attrs: { d: 'M 0 0 L 10 0 L 10 10 L 0 10 Z M 4 4 L 6 4 L 6 6 L 4 6 Z', transform: 'translate(150 80)' } }]), 'DIMENSION~3~M 10 110 L 60 110 M 12 109 L 10 110 L 12 111~d~~0~~0.4', 'TEARDROP~1'],
  { layers: ['21~Inner1~#00f~true~false~true~~', '22~Inner2~#00f~true~false~true~~Plane', '23~Inner3~#00f~true~false~false~~'] })
  ok(b4.copperLayers.join() === 'F.Cu,In1.Cu,In2.Cu,B.Cu' && b4.copperThickness['In1.Cu'] === INNER_CU && b4.copperThickness['F.Cu'] === 0.035, 'benutzte Innenlagen, innen dünneres Kupfer')
  ok(b4.zones.some(z => z.layer === 'In2.Cu' && z.holes?.[0].length === 1 && b4.nets[z.net] === 'GND') && b4.footprints[0].pads[0].layers.includes('In2.Cu'), 'Versorgungsebene mit Aussparung, Durchsteckpads auf allen Lagen')
  ok(b4.tracks.filter(t => t.layer === 'F.Cu' && t.m).length === 2 && b4.graphics.some(g => g.layer === 'F.SilkS' && g.shape.t === 'circle' && near(g.shape.r, 10 * U)), 'Kreis auf Kupfer als zwei Bögen, im Druck als Kreis')
  const polys = b4.graphics.filter(g => g.shape.t === 'poly' && g.shape.fill), logo = polys.find(g => g.layer === 'B.SilkS')
  ok(polys.filter(g => g.layer === 'F.SilkS').length === 1 && !!logo && logo.shape.t === 'poly' && near(Math.abs(polyArea(logo.shape.pts)) / U / U, 96, 0.1) && near(Math.min(...logo.shape.pts.map(p => p.x)), 150 * U), 'Rechteck ohne Angabe ist gefüllt, „none" nicht; eingefügte Grafik mit Loch an ihrem Platz')
  ok(b4.graphics.filter(g => g.layer === 'F.SilkS' && g.shape.t === 'line').length >= 3 + 4, 'Bemaßung auf dem Bestückungsdruck wird gedruckt')
  const kids = [{ nodeName: 'polyline', attrs: { points: '95 55 105 55 105 65 95 65' } }], model = (layer: number, th: number) => std([lib(100, 60, th, layer, 'package`M`', [pad('RECT', 100, 60, 6, 4, { layer, rot: th }), node({ layerid: '19', c_etype: 'outline3D', uuid: '0123456789abcdef0123456789abcdef', title: 'M_H2.0', c_width: '10', c_height: '10', c_rotation: `0,0,${(th + 30) % 360}`, z: '1', c_origin: '0,0' }, kids)])]).footprints[0].models[0]
  ok(model(1, 90).rotate[2] === 30 && near(model(1, 90).offset[2], U) && near(model(1, 90).offset[0], 0) && model(2, 90).rotate[2] === 330 && model(1, 90).path === 'easyeda:0123456789abcdef0123456789abcdef', '3D-Modell: Kennung, Mitte und Drehung ohne die des Bauteils, unten gespiegelt')
}

console.log('Regeln, Umriss aus zwei Platinen, mehrere Platinen')
{
  const b5 = std([pad('RECT', 20, 20, 6, 4, { net: 'GND' }), pad('RECT', 40, 20, 6, 4, { net: 'VBUS' }), pad('RECT', 60, 20, 6, 4, { net: 'SIG' })], {
    DRCRULE: { Default: { trackWidth: 1, clearance: 0.6, viaHoleDiameter: 2.4, viaHoleD: 1.2 }, Leistung: { trackWidth: 4, clearance: 1.2, nets: ['VBUS'] }, leer: { trackWidth: 3 } },
    routerRule: { unit: 'mil', trackWidth: 10, specialNets: [{ net: 'GND', width: 20 }, { net: 'SIG', width: 10 }, { net: 'fehlt', width: 30 }] }, netColors: { GND: { color: '#112233' } } })
  const cl = b5.rules!.classes!
  ok(cl.length === 2 && near(cl[0].trackWidth!, 1.016) && near(cl[0].clearance!, 0.305) && cl[0].nets.join() === 'VBUS' && cl[1].nets.join() === 'GND' && near(cl[1].trackStd!, 0.508) && cl[1].trackWidth === undefined, 'Regeln je Netz; Breiten des Autorouters nur als Breite für neue Bahnen')
  ok(b5.rules!.netColors?.gnd === '#112233' && b5.warnings.some(w => /„leer" der Datei nennt keine Netze/.test(w)), 'Netzfarben; Regel ohne Netze wird genannt')
  // zweite Platine an der unteren Kante angesetzt (offener Linienzug): zusammen ein L, die gemeinsame Kante ist die Trennlinie
  const l = std(['TRACK~1~10~~0 120 0 200 100 200 100 120~e2~0']), A = Math.abs(polyArea(l.outline[0])) / U / U
  ok(near(A, 200 * 120 + 100 * 80, 1) && l.outline.length === 1 && l.graphics.some(g => g.layer === 'Cmts.User') && l.warnings.some(w => /Kante an Kante/.test(w)), `angesetzte zweite Platine gehört zur Kontur (${A.toFixed(0)} Flächeneinheiten), Trennlinie wird genannt`)
  const more = std(['TRACK~1~10~~300 0 350 0 350 50 300 50 300 0~e3~0', 'CIRCLE~100~60~20~1~10~e4~0~~~'])
  ok(more.outline.length === 2 && more.warnings.some(w => /1 weitere geschlossene Kontur/.test(w)), 'Kontur daneben wird genannt, Kreis innen ist ein Ausschnitt')
  const strich = std(['TRACK~1~10~~50 60 90 60~e5~0'])
  ok(strich.outline.length === 1 && strich.warnings.some(w => /^1 offene Linie/.test(w)) && !more.warnings.some(w => /offene Linie/.test(w)), 'loser Strich auf der Umrisslage wird gemeldet')
  const one = (n: number) => JSON.stringify({ head: { docType: '3' }, shape: [EDGE, ...Array.from({ length: n }, (_, i) => lib(20 + 30 * i, 20, 0, 1, 'package`R`', [pad('RECT', 20 + 30 * i, 20, 6, 4)]))] })
  const proj = JSON.stringify({ pcbs: [{ uuid: 'aa', title: 'Klein', dataStr: one(1) }, { uuid: 'bb', title: 'Haupt', dataStr: one(4) }] }), names = listEasyedaBoards(new TextEncoder().encode(proj))
  const big = importEasyedaStdText(proj, 'P'), small = importEasyedaStdText(proj, 'P', { pcb: 'klein' }), byId = importEasyedaStdText(proj, 'P', { pcb: 'aa' })
  ok(names.map(n => `${n.id}/${n.title}/${n.parts}`).join() === 'bb/Haupt/4,aa/Klein/1' && big.footprints.length === 4 && small.footprints.length === 1 && byId.footprints.length === 1 && big.warnings.some(w => /2 Platinen – geöffnet ist „Haupt" \(4 Bauteile\)\. Außerdem darin: „Klein"/.test(w)), 'mehrere Platinen: Liste, Wahl nach Name oder Kennung, Hinweis auf die anderen')
  let err = ''; try { importEasyedaStdText(proj, 'P', { pcb: 'fehlt' }) } catch (e) { err = (e as Error).message }
  ok(/„fehlt" gibt es in diesem Projekt nicht\. Vorhanden: „Haupt"/.test(err), 'unbekannte Platine: Meldung statt stiller anderer Platine')
}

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
{
  // Bezugspunkt 240 mm neben den Pads (alte Bauformen): Er rückt in die Mitte der Pads, auf der Platine bewegt sich nichts
  const x = importEasyedaStdText(JSON.stringify({ head: { docType: '3', x: 4000, y: 3000 }, shape: ['TRACK~1~10~~4000 3000 4200 3000 4200 3100 4000 3100 4000 3000~a~0', lib(5000, 3050, 90, 1, 'package`ALT`', [rectPad(4047, 3050, 1, 'A', '1'), rectPad(4053, 3050, 1, 'B', '2'), 'TEXT~P~4044~3045~0.6~0~0~3~~4.5~R9~M 0 0~~b~~0'])] }), 'T'), f = x.footprints[0]
  ok(near(f.at.x, 4050 * U) && near(f.at.y, 3050 * U) && near(f.pads[0].at.x, 4047 * U) && f.pads.every(p => { const q = rotate(p.local, f.rot); return near(f.at.x + q.x, p.at.x) && near(f.at.y + q.y, p.at.y) }) && x.warnings.some(w => /^Bei 1 Bauteil\(en\) liegt der Bezugspunkt .*: R9$/.test(w)), 'ferner Bezugspunkt rückt in die Mitte der Pads')
}

for (const file of process.argv.slice(2)) {
  try {
    const x = importBoard(basename(file), new Uint8Array(readFileSync(file))), c = checkLayout(x), d = runDrc(x)
    console.log(`${basename(file)}: ${(x.bbox.maxX - x.bbox.minX).toFixed(1)} × ${(x.bbox.maxY - x.bbox.minY).toFixed(1)} mm, ${x.footprints.length} Bauteile, ${x.footprints.reduce((s, f) => s + f.pads.length, 0)} Pads, ${x.nets.length - 1} Netze, ${x.tracks.length} Leiterbahnen, ${x.vias.length} Vias, offen ${c.airwires.length}, Kurzschlüsse ${c.clashes.filter(k => k.short).length}, DRC-Fehler ${d.violations.filter(v => v.severity === 'error').length}`)
    for (const w of x.warnings) console.log('   Hinweis: ' + w)
  } catch (e) { ok(false, `${basename(file)}: ${(e as Error).message}`) }
}
console.log(failed ? `\n${failed} FEHLER` : '\nEasyEDA Standard: alles in Ordnung')
process.exit(failed ? 1 : 0)
