// Gegenprüfung der Fertigungsdaten: Jede Datei wird gegen das Layout gehalten – was fehlt, zu viel ist, zu schmal ist oder
// sich nicht prüfen lässt, muss auffallen:  npx tsx tests/verify.ts
import { exportGerbers, fabBlockers, fabOptionsFor } from '../src/core/export/gerber'
import { compareRasters, compareWithReference, referenceFiles, verifyFab, wantedHoles } from '../src/core/export/verify'
import { fabFileInfo, roleOfInfo } from '../src/core/export/fabFiles'
import { emptyBoard } from '../src/core/schematic/toBoard'
import { stackNames } from '../src/core/edit/layers'
import { Raster } from '../src/core/raster'
import { customPad } from '../src/core/geom'
import type { Board, Footprint, Graphic, Pad, TextItem, Track, Vec2, Via } from '../src/core/model'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FEHLER '} ${m}`); if (!c) failed++ }
const P = (x: number, y: number): Vec2 => ({ x, y })
const box = (x0: number, y0: number, x1: number, y1: number): Vec2[] => [P(x0, y0), P(x1, y0), P(x1, y1), P(x0, y1)]
const CU = stackNames(4), date = new Date('2026-12-05T10:00:00Z')
const pad = (num: string, x: number, y: number, net: number, more: Partial<Pad> = {}): Pad => ({ num, type: 'smd', shape: 'rect', at: P(x, y), local: P(0, 0), rot: 0, rratio: 0, size: P(1, 1.4), layers: ['F.Cu', 'F.Mask', 'F.Paste'], net, ...more })
const fp = (ref: string, pads: Pad[], graphics: Graphic[] = []): Footprint => ({ ref, value: '', lib: 'T:P', at: pads[0].at, rot: 0, side: 'top', pads, graphics, localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: false })
const tr = (layer: string, x0: number, y0: number, x1: number, y1: number, w = 0.2, net = 1): Track => ({ layer, a: P(x0, y0), b: P(x1, y1), w, net })
const via = (x: number, y: number, more: Partial<Via> = {}): Via => ({ at: P(x, y), d: 0.6, drill: 0.3, net: 1, ...more })
const text = (s: string, x: number, y: number, layer: string, more: Partial<TextItem> = {}): TextItem => ({ layer, text: s, at: P(x, y), rot: 0, size: 1.2, thickness: 0.15, mirror: layer.startsWith('B'), justify: 'left', vAlign: 'bottom', ...more })
const g = (layer: string, shape: Graphic['shape']): Graphic => ({ layer, shape })
const b: Board = {
  ...emptyBoard('Prüfling', 50, 30), copperLayers: CU, copperThickness: Object.fromEntries(CU.map(l => [l, 0.035])), nets: ['', 'A', 'B'],
  outline: [box(0, 0, 50, 30), box(40, 20, 44, 24)],
  footprints: [
    fp('U1', [pad('1', 5, 5, 1), pad('2', 8, 5, 2, { shape: 'roundrect', rratio: 0.25, rot: 30 }), pad('3', 12, 5, 1, { shape: 'oval', size: P(2, 1) }), pad('4', 16, 5, 1, { ...customPad([P(-1, -1), P(1, -1), P(1, 0), P(0, 1), P(-1, 1)]) })], [g('F.SilkS', { t: 'circle', c: P(5, 9), r: 1, w: 0, fill: false }), g('F.SilkS', { t: 'arc', a: P(8, 9), m: P(9, 8), b: P(10, 9), w: 0.15 })]),
    fp('J1', [pad('1', 25, 5, 2, { type: 'thru', shape: 'oval', size: P(1.4, 2.4), drill: { d: 0.6, w: 1.6 }, layers: [...CU, 'F.Mask', 'B.Mask'], rot: 45 }), pad('2', 30, 5, 1, { type: 'thru', shape: 'circle', size: P(1.8, 1.8), drill: { d: 1 }, layers: [...CU, 'F.Mask', 'B.Mask'] })]),
    fp('H1', [pad('', 45, 5, 0, { type: 'np_thru', shape: 'circle', size: P(3.2, 3.2), drill: { d: 3.2 }, layers: ['F.Mask', 'B.Mask'] })])
  ],
  tracks: [tr('F.Cu', 5, 15, 20, 15, 0.1), tr('B.Cu', 5, 15, 20, 15, 0.25), tr('In1.Cu', 5, 18, 20, 18, 0.127), tr('In2.Cu', 5, 20, 20, 20, 0.15), { ...tr('F.Cu', 30, 15, 36, 15), m: P(33, 12) }],
  vias: [via(5, 25), via(8, 25, { tentTop: false }), via(11, 25, { span: ['F.Cu', 'In1.Cu'] })],
  texts: [text('R12', 20, 25, 'F.SilkS'), text('unten', 30, 25, 'B.SilkS'), text('neben', 55, 12, 'F.SilkS'), text('Cu', 35, 28, 'F.Cu', { knockout: 0.3 })],
  graphics: [g('F.Mask', { t: 'poly', pts: box(33, 18, 36, 20), w: 0, fill: true }), g('F.Cu', { t: 'line', a: P(22, 20), b: P(28, 20), w: 0.3 }), g('B.SilkS', { t: 'line', a: P(10, 10), b: P(14, 10), w: 0 })]
}
const opts = { ...fabOptionsFor(b), date }, files = exportGerbers(b, opts), by = (role: string) => files.find(f => f.role === role)!
const all = verifyFab(b, files, opts)
/** Prüfergebnis einer geänderten Datei */
const edit = (role: string, change: (s: string) => string) => { const f = by(role), n = change(f.content); if (n === f.content) return { ok: true, detail: 'nichts geändert', state: undefined }; return verifyFab(b, files.map(x => x === f ? { ...x, content: n } : x), opts).find(r => r.role === role)! }
const caught = (role: string, name: string, change: (s: string) => string, want = /./) => { const r = edit(role, change); ok(!r.ok && r.state !== undefined && want.test(r.detail), `${name}: ${r.detail}`) }
/** Strich (D02 … D01) entfernen, der an einem Punkt beginnt */
const at = (x: number, y: number) => `X${Math.round(x * 1e6)}Y${Math.round(-y * 1e6)}`
const cutStroke = (x: number, y: number) => (s: string) => { const l = s.split('\n'), i = l.indexOf(at(x, y) + 'D02*'); if (i < 0) return s; let n = 1; while (/D01\*$/.test(l[i + n] ?? '')) n++; l.splice(i, n); return l.join('\n') }

console.log('Unveränderte Dateien')
ok(all.length === files.length && all.every(r => r.ok && r.state === 'ok'), `alle ${all.length} Dateien bestehen` + all.filter(r => !r.ok).map(r => `\n        ${r.role}: ${r.detail}`).join(''))
ok(/geschlossen/.test(all.find(r => r.role === 'Platinenkontur')!.detail) && /1 Ausschnitt/.test(all.find(r => r.role === 'Platinenkontur')!.detail), 'Umriss: ' + all.find(r => r.role === 'Platinenkontur')!.detail)
ok([0.02, 0.1, 0.25].every(dx => verifyFab(b, files, opts, dx).every(r => r.ok)), 'auch mit feinerem und gröberem Raster')
{
  const empty: Board = { ...emptyBoard('Leer', 20, 20) }, r = verifyFab(empty, exportGerbers(empty, opts), opts)
  ok(r.every(x => x.ok) && /leer/.test(r.find(x => x.role === 'Kupfer oben')!.detail), 'leere Lage wird als leer genannt, nicht als verglichen')
}

console.log('Kupfer')
caught('Kupfer oben', 'fehlende Bahn von 0,1 mm Breite', cutStroke(5, 15), /fehlt in der Datei/)
caught('Kupfer innen 1', 'fehlende Bahn auf der Innenlage', cutStroke(5, 18), /fehlt in der Datei/)
caught('Kupfer unten', 'zusätzlicher Strich', s => s.replace('M02*', `${at(10, 20)}D02*\n${at(14, 20)}D01*\nM02*`), /steht nur in der Datei/)
caught('Kupfer oben', 'Bahn 0,03 mm zu schmal', s => s.replace('C,0.100000*', 'C,0.070000*'))
caught('Kupfer oben', 'Kupfer von Schrift und Zeichnung fehlt', cutStroke(22, 20))
caught('Kupfer oben', 'abgeschnittene Datei', s => s.replace('M02*', ''), /abgeschnitten/)
{ const r = edit('Kupfer oben', s => s.replace('%LPD*%', '%LPD*%\n%XYZ*%')); ok(!r.ok && r.state === 'unknown' && /nicht verstanden/.test(r.detail), 'unbekannter Befehl gilt nicht als geprüft: ' + r.detail) }

console.log('Lötstopp und Bestückungsdruck')
caught('Lötstopp oben', 'gezeichnete Öffnung fehlt', s => s.replace(new RegExp(`G36\\*\\n${at(33, 18)}D02\\*[\\s\\S]*?G37\\*\\n`), ''), /fehlt in der Datei/)
caught('Lötstopp oben', 'Öffnung eines Vias fehlt', s => s.replace(at(8, 25) + 'D03*\n', ''), /fehlt in der Datei/)
caught('Lötstopp unten', 'zu große Öffnung', s => s.replace(/C,1\.900000\*/, 'C,1.960000*'), /steht nur in der Datei/)
caught('Bestückungsdruck unten', 'dünner Strich ohne eigene Breite fehlt', cutStroke(10, 10), /fehlt in der Datei/)
{
  // Text neben der Platine: gehört zum Bild, ist aber kein Fehler
  const f = by('Bestückungsdruck oben'), l = f.content.split('\n'), i = l.findIndex(x => /^X5[5-9]\d{6}Y-\d+D02\*$/.test(x))
  ok(i > 0, 'Text neben der Platine steht in der Datei')
  caught('Bestückungsdruck oben', 'fehlt dort ein Strich, fällt es auf', () => { const m = l.slice(); let n = 1; while (/D01\*$/.test(m[i + n] ?? '')) n++; m.splice(i, n); return m.join('\n') }, /fehlt in der Datei/)
}

console.log('Umriss')
caught('Platinenkontur', 'offene Kontur', s => s.replace(`${at(0, 30)}D01*\n${at(0, 0)}D01*`, `${at(0, 30)}D01*\n${at(0, 0.3)}D01*`))
caught('Platinenkontur', 'winziger Spalt von 0,05 mm', s => s.replace(`${at(0, 30)}D01*\n${at(0, 0)}D01*`, `${at(0, 30)}D01*\n${at(0, 0.05)}D01*`), /nicht geschlossen/)
caught('Platinenkontur', 'Ausschnitt fehlt', cutStroke(40, 20))

console.log('Bohrungen')
ok(wantedHoles(b, true).length === 4 && wantedHoles(b, true, { from: 1, to: 2 }).length === 1 && wantedHoles(b, false).length === 1, 'Soll: 2 Vias, 2 Pads, 1 Sackloch, 1 Loch ohne Hülse')
caught('Bohrungen durchkontaktiert', 'Langloch endet an falscher Stelle', s => s.replace(/(G01X)([\d.]+)/, (_, p, x) => p + (+x + 0.1).toFixed(3)), /Bohrung fehlt/)
caught('Bohrungen durchkontaktiert', 'Langloch als Rundloch', s => s.replace(/G00(X[\d.]+Y[-\d.]+)\nM15\nG01.*\nM16\nG05/, '$1'), /J1-1/)
caught('Bohrungen durchkontaktiert', 'falscher Durchmesser', s => s.replace('T1C0.300', 'T1C0.400'))
caught('Bohrungen durchkontaktiert', 'doppelte Bohrung', s => s.replace('X5.000Y-25.000', 'X5.000Y-25.000\nX5.000Y-25.000'), /zu viel/)
caught('Bohrungen Lage 1 bis 2', 'Sackloch fehlt', s => s.replace('X11.000Y-25.000\n', ''), /Via/)
caught('Bohrungen nicht durchkontaktiert', 'abgeschnittene Datei', s => s.replace('M30', ''), /abgeschnitten/)
{
  const back = edit('Bohrungen durchkontaktiert', s => { const m = /G00(X[\d.]+Y[-\d.]+)\nM15\nG01(X[\d.]+Y[-\d.]+)/.exec(s)!; return s.replace(m[0], `G00${m[2]}\nM15\nG01${m[1]}`) })
  ok(back.ok && back.state === 'ok', 'Langloch andersherum gefräst ist dasselbe Loch')
}
{
  const inch: Board = { ...b, vias: [via(5, 25, { drill: 0.3302 })], tracks: [], texts: [], graphics: [] }, f = exportGerbers(inch, opts)
  ok(f.find(x => /-PTH/.test(x.name))!.content.includes('C0.3302\n') && verifyFab(inch, f, opts).every(r => r.ok), 'Bohrer mit krummem Maß (13 mil) wird genau geschrieben')
  const none: Board = { ...b, vias: [via(5, 25, { drill: 0.00001 }), via(8, 25)] }
  ok(fabBlockers(none).some(x => /1 Bohrung ist in der Datei kleiner als 0,05 mm/.test(x)) && !fabBlockers(b).length, 'Platzhalter-Bohrung sperrt den Export')
}

console.log('Paket')
for (const role of ['Kupfer innen 2', 'Lötstopp unten', 'Lotpaste oben', 'Bohrungen Lage 1 bis 2', 'Bohrungen nicht durchkontaktiert', 'Platinenkontur']) {
  const r = verifyFab(b, files.filter(f => f.role !== role), opts); ok(r.some(x => x.role === role && !x.ok && /fehlt im Paket/.test(x.detail)), `${role} fehlt: wird gemeldet`)
}
caught('Gerber-Jobdatei', 'Jobdatei nennt falsche Lagenzahl', s => s.replace('"LayerNumber": 4', '"LayerNumber": 2'), /2 statt 4 Lagen/)
caught('Gerber-Jobdatei', 'Jobdatei nennt eine Datei, die nicht beiliegt', s => s.replace(/("FilesAttributes": \[)/, '$1\n    { "Path": "x.GTL", "FileFunction": "Copper,L1,Top" },'), /nicht bei/)
ok(verifyFab(b, [{ name: 'x.gbr', role: 'Sonstiges', content: by('Kupfer oben').content }], opts)[0].state === 'unknown', 'Datei ohne Soll-Bild: ungeprüft, nicht in Ordnung')

console.log('Bildvergleich')
{
  const mk = (f: (r: Raster) => void) => { const r = new Raster(200, 200, 0, 0, 20); f(r); return r }, a = mk(r => r.fillPoly(box(2, 2, 8, 8)))
  ok(!compareRasters(a, mk(r => r.fillPoly(box(2, 2, 8, 8)))).spots.length && compareRasters(a, mk(r => { r.fillPoly(box(2, 2, 8, 8)); r.data[50 * 200 + 5] = 1 })).spots.length === 0, 'einzelner Bildpunkt zählt nicht')
  const c = compareRasters(a, mk(r => { r.fillPoly(box(2, 2, 8, 8)); r.fillPoly(box(5, 5, 5.05, 6), 0); r.fillPoly(box(9, 9, 9.5, 9.5)) }))
  ok(c.spots.length === 2 && Math.abs(c.mm2 - 0.3) < 0.03 && compareRasters(a, mk(r => { r.fillPoly(box(2, 2, 8, 8)); r.fillPoly(box(5, 5, 5.05, 6), 0) }), true).spots.length === 0, 'Haarriss und Fleck: zwei Stellen; beim Vergleich mit fremden Dateien zählt der Haarriss nicht')
}

console.log('Dateien erkennen')
{
  const G = '%FSLAX46Y46*%\n%MOMM*%\nM02*', D = 'M48\nMETRIC\n%\nM30', role = (n: string, t = /\.(drl|xln|txt)$/i.test(n) ? D : G) => roleOfInfo(fabFileInfo(n, t), 4) ?? fabFileInfo(n, t).kind
  const names: [string, string][] = [
    ['Platine.GTL', 'Kupfer oben'], ['Platine.GBL', 'Kupfer unten'], ['Platine.G1', 'Kupfer innen 1'], ['Platine.G2', 'Kupfer innen 2'], ['x-F_Cu.gbr', 'Kupfer oben'], ['x-In2_Cu.gbr', 'Kupfer innen 2'], ['x-B_Cu.gbr', 'Kupfer unten'], ['x-F_Mask.gbr', 'Lötstopp oben'], ['x-B_Paste.gbr', 'Lotpaste unten'], ['x-F_Silkscreen.gbr', 'Bestückungsdruck oben'], ['x-Edge_Cuts.gbr', 'Platinenkontur'],
    ['Gerber_TopLayer.GTL', 'Kupfer oben'], ['Gerber_TopSolderMaskLayer.GTS', 'Lötstopp oben'], ['Gerber_BottomPasteMaskLayer.GBP', 'Lotpaste unten'], ['Gerber_InnerLayer1.G1', 'Kupfer innen 1'], ['Gerber_BoardOutlineLayer.GKO', 'Platinenkontur'], ['copper_top.gbr', 'Kupfer oben'], ['soldermask_bottom.gbr', 'Lötstopp unten'],
    ['x-PTH.drl', 'Bohrungen durchkontaktiert'], ['x-NPTH.drl', 'Bohrungen nicht durchkontaktiert'], ['Drill_PTH_Through_Via.DRL', 'Bohrungen durchkontaktiert'], ['x-L1-L2.DRL', 'drill'], ['Name.TXT', 'drill'], ['Status Report.TXT', 'drill'], ['x.gbrjob', 'job'], ['Platine.GP1', 'copper'], ['readme.md', 'other']
  ]
  const bad = names.filter(([n, r]) => role(n, n === 'readme.md' ? 'Hallo' : undefined) !== r)
  ok(!bad.length, `nach Namen: ${names.length} übliche Schreibweisen` + bad.map(([n, r]) => ` – ${n}: ${role(n)} statt ${r}`).join(''))
  ok(roleOfInfo(fabFileInfo('beliebig.gbr', '%TF.FileFunction,Copper,L3,Inr*%\n' + G), 4) === 'Kupfer innen 2' && roleOfInfo(fabFileInfo('x.GTL', 'G04 #@! TF.FileFunction,Soldermask,Bot*\n' + G), 4) === 'Lötstopp unten' && roleOfInfo(fabFileInfo('x.drl', 'M48\n; #@! TF.FileFunction,Plated,1,2,Blind\n%\nM30'), 4) === 'Bohrungen Lage 1 bis 2', 'was die Datei selbst sagt, geht vor')
  ok(files.every(f => { const r = roleOfInfo(fabFileInfo('x', f.content), 4); return r === f.role || /IPC|Jobdatei/.test(f.role) }), 'eigene Dateien erkennen sich an ihrem Inhalt')
}

console.log('Vergleich mit dem Layoutprogramm')
{
  // Referenz: dieselbe Platine, um 100/50 mm verschoben, anders benannt, ohne X2-Angaben
  const shifted: Board = JSON.parse(JSON.stringify(b)); const mv = (p: Vec2) => { p.x += 100; p.y -= 50 }
  shifted.outline.flat().forEach(mv); shifted.bbox = { minX: 100, minY: -50, maxX: 150, maxY: -20 }
  for (const f of shifted.footprints) { for (const p of f.pads) mv(p.at); for (const q of f.graphics) for (const p of [(q.shape as { a?: Vec2 }).a, (q.shape as { b?: Vec2 }).b, (q.shape as { m?: Vec2 }).m, (q.shape as { c?: Vec2 }).c]) if (p) mv(p) }
  for (const t of shifted.tracks) { mv(t.a); mv(t.b); if (t.m) mv(t.m) } for (const v of shifted.vias) mv(v.at); for (const t of shifted.texts) mv(t.at)
  for (const q of shifted.graphics) if (q.shape.t === 'poly') q.shape.pts.forEach(mv); else if (q.shape.t === 'line') { mv(q.shape.a); mv(q.shape.b) }
  const strip = (s: string) => s.replace(/^%TF.*\n/gm, '').replace(/^; #@!.*\n/gm, ''), NAMES: Record<string, string> = { 'Kupfer oben': 'x-F_Cu.gbr', 'Kupfer unten': 'x-B_Cu.gbr', 'Kupfer innen 1': 'x-In1_Cu.gbr', 'Kupfer innen 2': 'x-In2_Cu.gbr', 'Lötstopp oben': 'x-F_Mask.gbr', 'Lötstopp unten': 'x-B_Mask.gbr', 'Lotpaste oben': 'x-F_Paste.gbr', 'Platinenkontur': 'x-Edge_Cuts.gbr', 'Bestückungsdruck oben': 'x-F_Silkscreen.gbr', 'Bohrungen durchkontaktiert': 'x-PTH.drl', 'Bohrungen nicht durchkontaktiert': 'x-NPTH.drl' }
  const refs = exportGerbers(shifted, opts).filter(f => NAMES[f.role]).map(f => ({ name: NAMES[f.role], text: strip(f.content) })), cmp = compareWithReference(b, files, refs)
  ok(cmp.length === 11 && cmp.every(c => c.blobs === 0 && c.agreement === 1) && ['Kupfer innen 2', 'Bestückungsdruck oben'].every(l => cmp.some(c => c.layer === l)), `alle Lagen samt Innenlagen, Druck und beiden Bohrdateien, Versatz erkannt (${cmp.length} Vergleiche)`)
  const r = referenceFiles(b, [...refs, { name: 'notiz.txt', text: 'Hallo' }])
  ok(r.skipped.map(s => s.name).join() === 'notiz.txt' && r.skipped.every(s => s.why.length > 10), 'was nicht verglichen wird, steht mit Grund dabei')
  // Bestückungsdruck: Linien zählen, Schrift nicht
  const silk = refs.find(x => /Silk/.test(x.name))!, bareSilk = { ...silk, text: silk.text.replace(/^X.*D0[123]\*$/gm, '') }, lost = compareWithReference(b, files, [refs.find(x => /Edge/.test(x.name))!, bareSilk]).find(c => /druck/.test(c.layer))!
  ok(lost.blobs > 0 && lost.agreement === 0 && /es fehlt z\. B\./.test(lost.note) && /Schrift .* nicht verglichen/.test(lost.note), `fehlende Druckzeichnung fällt auf („${lost.note}")`)
  const words: Board = { ...b, graphics: b.graphics.filter(g => !/SilkS/.test(g.layer)), footprints: b.footprints.map(f => ({ ...f, graphics: f.graphics.filter(g => !/SilkS/.test(g.layer)) })) }
  ok(referenceFiles(words, [silk]).skipped[0]?.name === silk.name && /ohne gezeichnete Linien/.test(referenceFiles(words, [silk]).skipped[0].why), 'nur Schrift im Druck: nicht verglichen, mit Grund')
  // alle Bohrungen in einer Datei bzw. Vias und Pads getrennt
  const pth = refs.find(x => x.name === 'x-PTH.drl')!, npth = refs.find(x => x.name === 'x-NPTH.drl')!, prof = refs.find(x => /Edge/.test(x.name))!
  const hits = (t: string, keep: (d: number) => boolean) => { const l = t.split('\n'), tools = new Map(l.map(x => /^T(\d+)C([\d.]+)/.exec(x)).filter(x => !!x).map(m => [m![1], +m![2]])); let on = true; return l.filter(x => { const s = /^T(\d+)$/.exec(x); if (s) on = s[1] === '0' || keep(tools.get(s[1])!); return on || /^M30/.test(x) }).join('\n') }
  const split = compareWithReference(b, files, [prof, { name: 'Drill_PTH_Through.DRL', text: hits(pth.text, d => d > 0.4) }, { name: 'Drill_PTH_Through_Via.DRL', text: hits(pth.text, d => d < 0.4) }, npth]).filter(c => /Bohr/.test(c.layer))
  ok(split.length === 2 && split.every(c => c.blobs === 0), 'Vias und Pads in zwei Dateien: zusammen verglichen')
  const one = compareWithReference(b, files, [prof, { name: 'Platine.TXT', text: pth.text.replace('M30\n', '') + npth.text.replace(/^[\s\S]*?\nT1C3\.200\n[\s\S]*?\nT1\n/, 'T9C3.2\nT9\n') }]).filter(c => /Bohr/.test(c.layer))
  ok(one.length === 1 && one[0].blobs === 0, 'eine gemeinsame Datei: gegen alle Bohrungen verglichen' + (one[0]?.blobs ? ' – ' + one[0].note : ''))
  const less = compareWithReference(b, files, [prof, { ...pth, text: pth.text.replace(/X105\.000Y25\.000\n/, '') }])
  ok(less.some(c => c.layer === 'Bohrungen durchkontaktiert' && c.blobs === 1 && /1 nur im Export/.test(c.note)), 'fehlende Bohrung wird gezählt')
  const flat: Board = { ...b, bbox: { minX: 0, minY: 0, maxX: 0, maxY: 0 } }
  ok(compareWithReference(flat, files, refs.slice(0, 2)).every(c => Number.isFinite(c.agreement)), 'Platine ohne Ausdehnung: keine Division durch null')
}

console.log(failed ? `\n${failed} Prüfung(en) fehlgeschlagen` : '\nGegenprüfung: alles in Ordnung')
process.exit(failed ? 1 : 0)
