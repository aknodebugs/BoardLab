// KiCad-Platinen lesen: jede Eigenheit des Formats an selbst gebauten Dateien.  npx tsx tests/kicadImport.ts
// Die erwarteten Werte stammen aus der Beschreibung des Formats (Lage, Drehsinn, Vorgaben, Versionsgrenzen) und sind von
// Hand gerechnet, nicht aus der Ausgabe des Importers übernommen.
import { importKicadPcb } from '../src/core/kicad/importPcb'
import { drillPos, padOutline, pointInPoly, polyArea } from '../src/core/geom'
import { refillZones } from '../src/core/edit/pour'
import { runDrc } from '../src/core/drc'
import { importNotes } from '../src/core/import/notes'
import { loadProject, saveProject } from '../src/core/edit/project'
import { exportGerbers } from '../src/core/export/gerber'
import { orderCheck } from '../src/core/export/order'
import { textStrokes } from '../src/core/export/strokeFont'
import { isPin, viaLayers, type Board, type Pad, type Shape, type TextItem, type Vec2 } from '../src/core/model'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FAIL '} ${m}`); if (!c) failed++ }
const near = (a: number | undefined, b: number, t = 1e-4) => a !== undefined && Math.abs(a - b) <= t
const at = (p: Vec2 | undefined, x: number, y: number, t = 1e-4) => !!p && near(p.x, x, t) && near(p.y, y, t)
const show = (p: Vec2 | undefined) => p ? `${+p.x.toFixed(4)}/${+p.y.toFixed(4)}` : '–'
const area = (p: Vec2[] | undefined) => p ? Math.abs(polyArea(p)) : 0
const same = (a: Vec2[] | undefined, b: number[][], t = 1e-4) => !!a && a.length === b.length && a.every((p, i) => at(p, b[i][0], b[i][1], t))
/** Dieselben Eckpunkte, gleich mit welchem Punkt und in welchem Umlaufsinn sie beginnen */
const sameLoop = (a: Vec2[] | undefined, b: number[][], t = 1e-4) => !!a && a.length === b.length && b.every(([x, y]) => a.some(p => at(p, x, y, t)))

const V5 = 20171130, V8 = 20240108, V9 = 20241229, V10 = 20260206
const CU2 = '(0 "F.Cu" signal) (31 "B.Cu" signal)', CU4 = '(0 "F.Cu" signal) (1 "In1.Cu" signal) (2 "In2.Cu" signal) (31 "B.Cu" signal)'
interface Opt { v?: number; cu?: string; setup?: string; nets?: string; head?: string; bare?: boolean }
/** Platine 100 × 80 mm mit den Netzen 1 = A, 2 = B, 3 = GND */
const file = (body: string, o: Opt = {}) => `(kicad_pcb (version ${o.v ?? V8}) (generator "test") (general (thickness 1.6)) ${o.head ?? ''} (layers ${o.cu ?? CU2} (36 "B.SilkS" user) (37 "F.SilkS" user) (44 "Edge.Cuts" user))
  (setup ${o.setup ?? '(pad_to_mask_clearance 0)'}) ${o.nets ?? ((o.v ?? V8) >= 20251028 ? '' : '(net 0 "") (net 1 "A") (net 2 "B") (net 3 "GND")')}
  ${o.bare ? '' : [[0, 0, 100, 0], [100, 0, 100, 80], [100, 80, 0, 80], [0, 80, 0, 0]].map(([a, b, c, d]) => `(gr_line (start ${a} ${b}) (end ${c} ${d}) (layer "Edge.Cuts") (width 0.1))`).join(' ')}
  ${body})`
const load = (body: string, o: Opt = {}) => importKicadPcb(file(body, o), 'test')
/** Bauteil U1 mit den Pads `pads` */
const part = (pads: string, pos = '50 40', more = '', layer = 'F.Cu') => `(footprint "Lib:Teil" (layer "${layer}") (at ${pos}) (property "Reference" "U1" (at 0 -3 0) (layer "F.SilkS") (hide yes) (effects (font (size 1 1) (thickness 0.15)))) ${more} ${pads})`
const pads = (b: Board, ref = 'U1') => b.footprints.find(f => f.ref === ref)!.pads
/** Umriss eines Pads auf der Platine */
const out = (p: Pad) => padOutline(p)
const err = (t: string) => { try { importKicadPcb(t); return '' } catch (e) { return (e as Error).message } }
const warned = (b: Board, re: RegExp) => b.warnings.some(w => re.test(w))

// ---------- Formatstand ----------
console.log('Formatstand')
ok(/keine gültige/i.test(err('(kicad_sch (version 1))')), 'andere Datei wird abgelehnt')
ok(/neueren Format als KiCad 10.*16\.06\.2026/.test(err(file('', { v: 20260616 }))), 'ab 20260616 (Bauteile anders abgelegt) wird abgelehnt, mit Datum')
{
  const dev = load('', { v: 20260615 }), ten = load('', { v: V10 })
  ok(dev.footprints.length === 0 && warned(dev, /Entwicklungsversion nach KiCad 10/), '20260615 wird gelesen, mit Hinweis')
  ok(!ten.warnings.length, `KiCad 10 ohne Hinweis (${ten.warnings.join(' | ')})`)
}

console.log('Abgeschnittene Datei')
{
  const full = file(`(segment (start 10 10) (end 20 10) (width 0.3) (layer "F.Cu") (net 1)) (via (at 20 10) (size 0.8) (drill 0.4) (layers "F.Cu" "B.Cu") (net 1)) (segment (start 20 10) (end 30 10) (width 0.3) (layer "B.Cu") (net 1))`)
  const cut = (n: number) => importKicadPcb(full.slice(0, n), 'test'), RE = /^Die Datei ist abgeschnitten/
  ok(!warned(cut(full.length), /abgeschnitten|Klammern/), 'vollständige Datei: kein Hinweis')
  // ab dem Ende der Kontur an jeder Stelle: immer ein Hinweis, nie eine Bahn oder ein Via mit halben Maßen
  let silent = 0, odd = 0
  for (let n = full.indexOf('(segment'); n < full.length; n++) {
    const b = cut(n); if (!warned(b, RE)) silent++
    if (b.tracks.some(t => !near(t.w, 0.3) || !t.net || !near(Math.hypot(t.b.x - t.a.x, t.b.y - t.a.y), 10)) || b.vias.some(v => !near(v.drill, 0.4) || !v.net)) odd++
  }
  ok(!silent && !odd, `an jeder Stelle abgeschnitten: ${silent}× ohne Hinweis, ${odd}× mit halben Maßen`)
  ok(cut(full.indexOf('(via') + 30).tracks.length === 1 && warned(cut(full.indexOf('(via') + 30), /mitten in einem Via/), 'das angefangene Via fällt weg und ist genannt')
  ok(warned(importKicadPcb(full.replace('(via ', ') (via '), 'test'), /Hinter dem Ende der Platine/), 'überzählige Klammer: Hinweis, dass etwas fehlt')
  ok(importNotes(cut(full.length - 2).warnings)[0].level === 'wichtig' && importNotes(cut(full.length - 2).warnings)[0].topic === 'Datei', 'steht unter „wichtig"')
  const item = orderCheck(cut(full.length - 2)).items.find(i => i.id === 'file-broken')
  ok(item?.level === 'warn' && !orderCheck(cut(full.length)).items.some(i => i.id === 'file-broken'), 'auch die Bestellprüfung nennt es')
}

// ---------- Lagen ----------
console.log('Lagen')
{
  // KiCad 4/5: Kupferlagen dürfen beliebig heißen, dann zählt die Nummer
  const b = load(`(segment (start 1 1) (end 9 1) (width 0.3) (layer Top) (net 1)) (segment (start 1 2) (end 9 2) (width 0.3) (layer Masse) (net 3)) (segment (start 1 3) (end 9 3) (width 0.3) (layer Bottom) (net 2))
    (via (at 9 1) (size 0.8) (drill 0.4) (layers Top Bottom) (net 1)) (module Lib:X (layer Bottom) (at 20 20) (fp_text reference Q1 (at 0 0) (layer B.SilkS)) (pad 1 thru_hole circle (at 0 0) (size 2 2) (drill 1) (layers *.Cu *.Mask) (net 1 A)))`,
  { v: V5, cu: '(0 Top signal) (1 Masse signal) (2 Versorgung signal) (31 Bottom signal)' })
  ok(JSON.stringify(b.copperLayers) === '["F.Cu","In1.Cu","In2.Cu","B.Cu"]', `eigene Lagennamen → ${b.copperLayers.join(', ')}`)
  ok(b.tracks.map(t => t.layer).join() === 'F.Cu,In1.Cu,B.Cu', `Leiterbahnen auf ${b.tracks.map(t => t.layer).join(', ')}`)
  // Datei nur mit der Unterseite: oben bleibt eine leere Lage, das Kupfer kommt als „Kupfer unten" heraus
  const low = load('(segment (start 5 5) (end 9 5) (width 0.3) (layer "B.Cu") (net 1))' + part('(pad "1" thru_hole circle (at 0 0) (size 2 2) (drill 1) (layers "*.Cu" "*.Mask") (net 1 "A"))'), { cu: '(31 "B.Cu" signal)' })
  const cuFiles = (b2: Board) => exportGerbers(b2).filter(f => /^Kupfer/.test(f.role)).map(f => `${f.name.split('.').pop()} ${/FileFunction,([^*\n]+)/.exec(f.content)?.[1]} ${/D01\*/.test(f.content) ? 'Bahn' : 'ohne Bahn'}`).join(' | ')
  ok(low.copperLayers.join() === 'F.Cu,B.Cu' && warned(low, /einseitig \(nur Kupfer unten\)/), `nur B.Cu: ${low.copperLayers.join()} mit Hinweis`)
  ok(cuFiles(low) === 'GTL Copper,L1,Top ohne Bahn | GBL Copper,L2,Bot Bahn', cuFiles(low))
  // dasselbe bei einem Projekt, das noch nur mit der Unterseite gespeichert ist
  const old = loadProject(saveProject({ ...low, copperLayers: ['B.Cu'], warnings: [], footprints: low.footprints.map(f => ({ ...f, pads: f.pads.map(p => ({ ...p, layers: p.layers.filter(l => l !== 'F.Cu') })) })) }))
  ok(cuFiles(old) === cuFiles(low) && warned(old, /einseitig/) && old.footprints[0].pads[0].layers.includes('F.Cu'), 'gespeichertes Projekt ebenso')
  ok(load('', { cu: '(0 "F.Cu" signal)' }).copperLayers.join() === 'F.Cu', 'nur F.Cu bleibt eine Lage')
  ok(!b.vias[0].span && b.footprints[0].side === 'bottom', 'durchgehendes Via bleibt durchgehend, Bauteil unten')
  ok(pads(b, 'Q1')[0].layers.join() === 'F.Cu,In1.Cu,In2.Cu,B.Cu,F.Mask,B.Mask', `*.Cu und *.Mask aufgelöst (${pads(b, 'Q1')[0].layers.join()})`)
}
{
  // Formatstand 3 (2013): Kupfer von 15 (oben) nach 0 (unten) gezählt, die Innenlagen heißen „Inner…". Es zählt die Reihenfolge.
  const b = load('(segment (start 1 1) (end 9 1) (width 0.3) (layer Inner2.Cu) (net 1)) (segment (start 1 2) (end 9 2) (width 0.3) (layer Inner1.Cu) (net 1)) (segment (start 1 3) (end 9 3) (width 0.3) (layer F.Cu) (net 1))', { v: 3, cu: '(15 F.Cu signal) (2 Inner2.Cu signal) (1 Inner1.Cu signal) (0 B.Cu signal)' })
  ok(JSON.stringify(b.copperLayers) === '["F.Cu","In1.Cu","In2.Cu","B.Cu"]' && b.tracks.map(t => t.layer).join() === 'In1.Cu,In2.Cu,F.Cu', `Formatstand 3: ${b.copperLayers.join(', ')}; Bahnen ${b.tracks.map(t => t.layer).join(', ')}`)
}
{
  const b = load(part('(pad "1" smd rect (at 0 0) (size 1 1) (layers "F&B.Cu" "F.Mask")) (pad "2" thru_hole circle (at 4 0) (size 2 2) (drill 1) (layers "*In.Cu" "F.Cu"))'), { cu: CU4 })
  ok(pads(b)[0].layers.join() === 'F.Cu,B.Cu,F.Mask' && pads(b)[1].layers.join() === 'In1.Cu,In2.Cu,F.Cu', `F&B.Cu und *In.Cu: ${pads(b).map(p => p.layers.join()).join(' | ')}`)
}

// ---------- Netze ----------
console.log('Netze')
{
  // Nummer und Name widersprechen sich (zusammengeführte Platinen): der Name gilt
  const b = load(part('(pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu") (net 1 "B")) (pad "2" smd rect (at 3 0) (size 1 1) (layers "F.Cu") (net 2 "B")) (pad "3" smd rect (at 6 0) (size 1 1) (layers "F.Cu") (net 7 "NEU"))')
    + '(zone (net 1) (net_name "GND") (layer "F.Cu") (connect_pads (clearance 0.2)) (min_thickness 0.2) (fill yes) (polygon (pts (xy 1 1) (xy 9 1) (xy 9 9) (xy 1 9))) (filled_polygon (layer "F.Cu") (pts (xy 1 1) (xy 9 1) (xy 9 9) (xy 1 9))))'
    + '(segment (start 1 20) (end 9 20) (width 0.3) (layer "F.Cu") (net 2)) (segment (start 1 22) (end 9 22) (width 0.3) (layer "F.Cu") (net 55)) (segment (start 1 24) (end 9 24) (width 0.3) (layer "F.Cu") (net 0))')
  const n = (i: number) => b.nets[i]
  ok(pads(b).map(p => n(p.net)).join() === 'B,B,NEU', `Pads: Name geht vor Nummer (${pads(b).map(p => n(p.net)).join()})`)
  ok(warned(b, /1 Pad.*Netz.*(widersprech|Name)/i), 'der Widerspruch am Pad wird genannt')
  ok(n(b.zones[0].net) === 'GND' && n(b.pours![0].net) === 'GND', `Fläche: Name geht vor Nummer (${n(b.zones[0].net)})`)
  ok(b.tracks.map(t => t.net).join() === `${b.nets.indexOf('B')},0,0` && !b.nets.includes('55'), `Leiterbahnen: Nummer 2 → B, unbekannte Nummer → ohne Netz (${b.tracks.map(t => n(t.net) || '–').join()})`)
}
{
  // KiCad 10 kennt keine Nummern mehr – ein Netz darf auch „5" heißen
  const b = load(part('(pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu") (net "VCC")) (pad "2" smd rect (at 3 0) (size 1 1) (layers "F.Cu") (net "5"))') + '(segment (start 1 20) (end 9 20) (width 0.3) (layer "F.Cu") (net "VCC")) (via (at 9 20) (size 0.6) (drill 0.3) (layers "F.Cu" "B.Cu") (net "5"))', { v: V10 })
  ok(pads(b).map(p => b.nets[p.net]).join() === 'VCC,5' && b.nets[b.tracks[0].net] === 'VCC' && b.nets[b.vias[0].net] === '5' && b.nets.length === 3, `Netze nur mit Namen: ${b.nets.join('|')}`)
}

// ---------- Pads: Lage und Grundformen ----------
console.log('Pads')
{
  // Bauteil um 90° gedreht (gegen den Uhrzeigersinn, y nach unten): (2, 1) → (1, −2). Der Winkel am Pad ist absolut.
  const b = load(part('(pad "1" smd rect (at 2 1 90) (size 2 1) (layers "F.Cu" "F.Paste" "F.Mask") (net 1 "A")) (pad "2" smd roundrect (at -2 0 135) (size 2 1) (layers "F.Cu") (roundrect_rratio 0.1)) (pad "3" smd rect (at 0 3) (size 2 1) (layers "F.Cu"))', '50 40 90'))
  const [p, q, r] = pads(b)
  ok(at(p.at, 51, 38) && at(p.local, 2, 1) && p.rot === 90, `gedrehtes Bauteil: Pad bei ${show(p.at)}, lokal ${show(p.local)}, Winkel ${p.rot}°`)
  ok(sameLoop(out(p), [[50.5, 37], [51.5, 37], [51.5, 39], [50.5, 39]]), 'Umriss 2 × 1 steht hochkant')
  ok(q.rot === 135 && near(q.rratio, 0.1) && r.rot === 0, 'eigener Winkel bleibt; ohne Angabe liegt das Pad gerade, gleich wie das Bauteil steht')
  const u = load(part('(pad "1" smd rect (at 2 1 180) (size 2 1) (layers "B.Cu" "B.Paste" "B.Mask"))', '50 40 180', '', 'B.Cu')), s = pads(u)[0]
  ok(u.footprints[0].side === 'bottom' && at(s.at, 48, 39) && at(s.local, 2, 1), `Unterseite: Lage wird wie oben gerechnet (${show(s.at)})`)
}
{
  const b = load(part(`(pad "1" smd trapezoid (at 0 0) (size 2 1) (rect_delta 0.4 0) (layers "F.Cu")) (pad "2" smd trapezoid (at 0 5) (size 2 1) (rect_delta 0 0.4) (layers "F.Cu"))
    (pad "3" smd roundrect (at 5 0) (size 2 1) (layers "F.Cu") (roundrect_rratio 0) (chamfer_ratio 0.25) (chamfer top_right)) (pad "4" smd roundrect (at 5 5) (size 2 1) (layers "F.Cu") (roundrect_rratio 0.2) (chamfer_ratio 0.25) (chamfer bottom_left)) (pad "5" smd oval (at 10 0) (size 1 2) (layers "F.Cu")) (pad "6" smd circle (at 10 5) (size 1.5 1.5) (layers "F.Cu"))`, '0 0')), p = pads(b)
  ok(sameLoop(p[0].poly, [[-1, 0.7], [1, 0.3], [1, -0.3], [-1, -0.7]]), `Trapez, Kanten links und rechts verschieden lang: ${p[0].poly?.map(show).join(' ')}`)
  ok(sameLoop(p[1].poly, [[-1.2, 0.5], [1.2, 0.5], [0.8, -0.5], [-0.8, -0.5]]), `Trapez, Kanten oben und unten verschieden lang: ${p[1].poly?.map(show).join(' ')}`)
  ok(sameLoop(p[2].poly, [[-1, -0.5], [0.75, -0.5], [1, -0.25], [1, 0.5], [-1, 0.5]]), `abgeschrägte Ecke rechts oben: ${p[2].poly?.map(show).join(' ')}`)
  ok(near(area(p[3].poly), 2 - 0.03125 - 3 * (1 - Math.PI / 4) * 0.04, 1e-3) && p[3].poly!.some(q => at(q, -0.75, 0.5)) && p[3].poly!.some(q => at(q, -1, 0.25)), `Schräge links unten, die übrigen Ecken rund (Fläche ${area(p[3].poly).toFixed(4)} mm²)`)
  ok(p[4].shape === 'oval' && p[5].shape === 'circle' && p.every(q => q.size.x > 0), 'Langloch-Pad und runder Pad')
}
{
  // frei gezeichnete Pads
  const prim = (n: string, x: number, size: string, anchor: string, prims: string, rot = '') => `(pad "${n}" smd custom (at ${x} 0${rot}) (size ${size}) (layers "F.Cu" "F.Paste" "F.Mask") (net 1 "A") (options (clearance outline) (anchor ${anchor})) (primitives ${prims}))`
  const L = [[-1, -0.5], [1, -0.5], [1, 0.5], [0.2, 0.5], [0.2, 1.5], [-1, 1.5]], pts = (l: number[][]) => '(pts ' + l.map(([x, y]) => `(xy ${x} ${y})`).join(' ') + ')'
  const one = pads(load(part(prim('1', 0, '0.5 0.5', 'circle', `(gr_poly ${pts(L)} (width 0) (fill yes))`))))
  ok(one.length === 1 && one[0].shape === 'custom' && same(one[0].poly, L) && at(one[0].at, 50, 40) && at(one[0].size, 2, 3), `ein Vieleck bleibt Punkt für Punkt erhalten, Hüllmaß ${show(one[0].size)}`)
  // Bezugspunkt neben der Fläche: der winzige Anker ist kein Kupfer, der Bezugspunkt rückt ins Kupfer
  const far = [[1, -0.5], [3, -0.5], [3, 0.5], [1, 0.5]], dot = pads(load(part(prim('1', 0, '0.01 0.01', 'circle', `(gr_poly ${pts(far)} (width 0) (fill yes))`))))
  ok(dot.length === 1 && sameLoop(out(dot[0]), far.map(([x, y]) => [x + 50, y + 40])) && pointInPoly(dot[0].at.x, dot[0].at.y, out(dot[0])), `Ankerpunkt neben der Fläche entfällt, Bezugspunkt liegt im Kupfer (${dot.length} Pad, ${dot[0] && show(dot[0].at)})`)
  // abgesetzte Teile gehören zum selben Anschluss
  const two = pads(load(part(prim('1', 0, '1 1', 'rect', `(gr_poly ${pts([[3, -0.5], [5, -0.5], [5, 0.5], [3, 0.5]])} (width 0) (fill yes))`))))
  ok(two.length === 2 && two.every(p => p.num === '1' && p.net === 1) && near(area(out(two[0])) + area(out(two[1])), 3), `zwei abgesetzte Teile → zwei Pads mit derselben Nummer (Flächen ${two.map(p => area(out(p)).toFixed(2)).join(' + ')} mm²)`)
  // Anker und Strich verschmelzen: Quadrat 1 × 1, daran ein 0,4 breiter Strich, der 1 mm herausragt, mit rundem Ende
  const mix = pads(load(part(prim('1', 0, '1 1', 'rect', '(gr_line (start 0 0) (end 1.5 0) (width 0.4))'))))
  ok(mix.length === 1 && near(area(out(mix[0])), 1 + 0.4 + Math.PI * 0.02, 2e-3), `Anker und Strich verschmelzen (${area(out(mix[0])).toFixed(4)} mm², gerechnet 1,4628)`)
  // Schriftfeld für die Pad-Nummer (gr_bbox) und Vorlage für die Stege der Wärmefalle (gr_vector) sind kein Kupfer
  const box = pads(load(part(prim('1', 0, '0.5 0.5', 'circle', `(gr_poly ${pts(L)} (width 0) (fill yes)) (gr_bbox (start -3 -3) (end 3 3)) (gr_vector (start 0 0) (end 4 0) (width 0.3))`))))
  ok(box.length === 1 && same(box[0].poly, L), `Schriftfeld und Stegvorlage im Pad zählen nicht als Kupfer (${box.map(p => area(out(p)).toFixed(2)).join(' + ')} mm², richtig ${area(L.map(([x, y]) => ({ x, y }))).toFixed(2)})`)
  const line = pads(load(part(prim('1', 0, '0.5 0.5', 'circle', `(gr_poly ${pts(L)} (width 0) (fill yes))`, ' 90'))))
  ok(sameLoop(out(line[0]), L.map(([x, y]) => [50 + y, 40 - x])), 'eigene Form dreht mit dem Pad')
}

// ---------- Pads: Bohrungen ----------
console.log('Bohrungen')
{
  // Versatz: Die Bohrung liegt auf dem Bezugspunkt, die Form daneben. (0,5 | 0) im um 90° gedrehten Pad → (0 | −0,5)
  const b = load(part('(pad "1" thru_hole oval (at 1 0 90) (size 3 1.5) (drill 1 (offset 0.5 0)) (layers "*.Cu" "*.Mask") (net 1 "A")) (pad "2" thru_hole oval (at 8 0) (size 2 3) (drill oval 1 2) (layers "*.Cu" "*.Mask") (net 2 "B")) (pad "3" smd rect (at 15 0) (size 2 1) (drill (offset 0 1)) (layers "F.Cu"))', '10 10')), [p, q, r] = pads(b)
  ok(at(p.at, 11, 9.5) && at(drillPos(p), 11, 10) && near(p.drill?.d, 1), `Bohrung ${show(drillPos(p))}, Pad-Mitte ${show(p.at)}`)
  ok(near(q.drill?.d, 1) && near(q.drill?.w, 2), `Langloch 1 × 2 (${q.drill?.d} × ${q.drill?.w})`)
  ok(!r.drill && at(r.at, 25, 11), `SMD-Pad mit Versatz: keine Bohrung, Form bei ${show(r.at)}`)
}
{
  const b = load(part('(pad "" np_thru_hole circle (at 0 0) (size 5 5) (drill 3) (layers "*.Cu" "*.Mask")) (pad "" np_thru_hole circle (at 10 0) (size 3 3) (drill 3) (layers "*.Cu" "*.Mask"))')), p = pads(b)
  ok(p.length === 3 && p[0].type === 'np_thru' && near(p[0].drill?.d, 3), `Loch ohne Hülse mit Kupferring: ${p.map(q => q.type).join(', ')}`)
  const ring = p.find(q => q.type === 'connect')
  ok(!!ring && !ring.drill && ring.net === 0 && ring.num === '' && at(ring.size, 5, 5) && ring.layers.includes('F.Cu') && ring.layers.includes('B.Cu') && ring.layers.includes('F.Mask'), `der Ring ist ein eigenes Pad ohne Netz (${ring?.layers.join()})`)
  ok(p.filter(q => q.type === 'np_thru').length === 2, 'Loch ohne Ring bekommt kein Kupfer')
  const v = runDrc(b).violations.filter(x => x.kind !== 'silk' && x.kind !== 'overlap')
  ok(!v.length, `Regelprüfung meldet ein Loch nicht gegen den eigenen Ring${v.length ? ': ' + v[0].text : ''}`)
}
{
  const b = load(part('(pad "" thru_hole circle (at 0 0) (size 3.2 3.2) (drill 3.2) (layers "*.Cu" "*.Mask")) (pad "1" thru_hole circle (at 10 0) (size 3.2 3.2) (drill 3.2) (layers "*.Cu" "*.Mask") (net 1 "A")) (pad "2" thru_hole circle (at 20 0) (size 4 4) (drill 3.2) (layers "*.Cu" "*.Mask"))')), p = pads(b)
  ok(p.map(q => q.type).join() === 'np_thru,thru,thru' && !isPin(p[0]), `Loch ohne Ring und ohne Netz gilt als Loch ohne Hülse (${p.map(q => q.type).join()})`)
  ok(warned(b, /1 Bohrung\(en\) ohne Kupferring.*NPTH/), 'mit Hinweis')
}
{
  // Form je Lage (KiCad 9): innen und unten anders
  const b = load(part('(pad "1" thru_hole circle (at 0 0) (size 2 2) (drill 0.8) (layers "*.Cu" "*.Mask") (net 1 "A") (padstack (mode front_inner_back) (layer "Inner" (shape circle) (size 1.4 1.4)) (layer "B.Cu" (shape rect) (size 1.8 1.8))))'), { v: V9, cu: CU4 }), p = pads(b)
  const on = (l: string) => Math.max(...p.filter(q => q.layers.includes(l)).map(q => area(out(q))))
  ok(p[0].type === 'thru' && near(p[0].drill?.d, 0.8) && p.every(q => q.num === '1' && q.net === 1) && p.slice(1).every(q => q.type === 'connect'), `Form je Lage: ein Pad mit Bohrung und ${p.length - 1} Zusatzformen`)
  ok(near(on('F.Cu'), Math.PI, 0.01) && near(on('In1.Cu'), Math.PI * 0.49, 0.01) && near(on('In2.Cu'), Math.PI * 0.49, 0.01) && near(on('B.Cu'), 3.24, 0.01), `Kupfer je Lage ${['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu'].map(l => on(l).toFixed(2)).join(' / ')} mm² (3,14 / 1,54 / 1,54 / 3,24)`)
}
{
  // Ringe auf unbenutzten Lagen: weg, wo nichts anschließt; die Außenlagen bleiben auf Wunsch
  const hole = (n: string, x: number, keep: string) => `(pad "${n}" thru_hole circle (at ${x} 0) (size 2 2) (drill 1) (layers "*.Cu" "*.Mask") (remove_unused_layers yes) (keep_end_layers ${keep}) (net ${n} "${n === '1' ? 'A' : 'B'}"))`
  const b = load(part(hole('1', 0, 'yes') + hole('2', 10, 'no')) + '(segment (start 50 40) (end 50 30) (width 0.3) (layer "In1.Cu") (net 1)) (segment (start 60 40) (end 60 30) (width 0.3) (layer "B.Cu") (net 2))', { cu: CU4 }), [p, q] = pads(b)
  ok(p.bare?.join() === 'In2.Cu' && p.layers.includes('In1.Cu') && p.layers.includes('B.Cu'), `Außenlagen behalten: ohne Ring nur ${p.bare?.join()}`)
  ok(q.bare?.join() === 'F.Cu,In1.Cu,In2.Cu' && q.layers.includes('B.Cu'), `alle unbenutzten weg: ohne Ring ${q.bare?.join()}`)
}

// ---------- Pads: Ränder, Abstand, Anbindung ----------
console.log('Ränder, Abstand, Anbindung am Pad')
{
  const row = (extra: string, n = '1') => `(pad "${n}" smd rect (at 0 0) (size 1 1) (layers "F.Cu" "F.Paste" "F.Mask") (net 1 "A") ${extra})`
  const get = (extra: string, fp: string, o: Opt) => pads(load(part(row(extra), '50 40', fp), o))[0]
  const setup = '(pad_to_mask_clearance 0.05) (pad_to_paste_clearance -0.03) (pad_to_paste_clearance_ratio -0.1)'
  ok(get('(solder_mask_margin 0.1)', '(solder_mask_margin 0.2)', { v: V8 }).maskGrow === 0.1 && get('', '(solder_mask_margin 0.2)', { v: V8 }).maskGrow === 0.2 && get('', '', { v: V8 }).maskGrow === undefined, 'Lötstopp: Pad vor Bauteil vor Platine')
  ok(get('(solder_mask_margin 0)', '(solder_mask_margin 0.2)', { v: V8 }).maskGrow === 0.2, 'bis KiCad 8 heißt 0 „wie das Bauteil"')
  ok(get('(solder_mask_margin 0)', '(solder_mask_margin 0.2)', { v: V9, setup }).maskGrow === 0, 'ab KiCad 9 ist 0 ein eigener Wert')
  let p = get('(solder_paste_margin -0.05) (solder_paste_margin_ratio -0.2)', '', { v: V8, setup })
  ok(near(p.pasteMargin, -0.05) && near(p.pasteRatio, -0.2), 'Paste: eigener Rand und Anteil')
  p = get('', '(solder_paste_margin -0.04) (solder_paste_ratio -0.3)', { v: V5, setup })
  ok(near(p.pasteMargin, -0.04) && near(p.pasteRatio, -0.3), 'Paste: Vorgaben am Bauteil, auch in alter Schreibweise')
  p = get('', '', { v: V8, setup })
  ok(near(p.pasteMargin, -0.03) && near(p.pasteRatio, -0.1), `Paste: Vorgabe der Platine (${p.pasteMargin} / ${p.pasteRatio})`)
  p = get('(solder_paste_margin 0) (solder_paste_margin_ratio 0)', '', { v: V9, setup })
  ok(!p.pasteMargin && !p.pasteRatio, `Paste: ab KiCad 9 hebt eine 0 am Pad die Vorgabe der Platine auf (${p.pasteMargin} / ${p.pasteRatio})`)

  ok(get('(clearance 0.5)', '(clearance 0.3)', { v: V8 }).clearance === 0.5 && get('', '(clearance 0.3)', { v: V8 }).clearance === 0.3 && get('(clearance 0)', '(clearance 0.3)', { v: V8 }).clearance === 0.3, 'Abstand: Pad vor Bauteil, 0 heißt bis KiCad 8 „erben"')
  ok(get('(clearance 0.5)', '', { v: V8 }).clearanceOnly === true && get('', '', { v: V8 }).clearance === undefined && get('(clearance 0)', '(clearance 0.3)', { v: V9 }).clearance === undefined, 'eigener Abstand steht an Stelle der Netzklasse; eine 0 ab KiCad 9 lässt die Netzklasse gelten')

  const join = (extra: string, fp = '', type = 'smd') => pads(load(part(type === 'smd' ? row(extra) : `(pad "1" thru_hole circle (at 0 0) (size 2 2) (drill 1) (layers "*.Cu" "*.Mask") (net 1 "A") ${extra})`, '50 40', fp)))[0].join
  ok([0, 1, 2].map(n => join(`(zone_connect ${n})`)?.how).join() === 'none,relief,solid', 'Anbindung 0/1/2 = keine, Wärmefalle, voll')
  ok(join('(zone_connect 3)')?.how === 'solid' && join('(zone_connect 3)', '', 'thru')?.how === 'relief', 'Anbindung 3: Wärmefalle nur an Durchsteckpads')
  ok(join('', '(zone_connect 2)')?.how === 'solid' && join('(zone_connect 1)', '(zone_connect 2)')?.how === 'relief' && join('') === undefined, 'Vorgabe am Bauteil, das Pad geht vor')
  const j = join('(thermal_bridge_width 0.6) (thermal_gap 0.35)')
  ok(near(j?.width, 0.6) && near(j?.gap, 0.35) && j?.how === undefined, 'eigene Maße der Wärmefalle')
}

// ---------- Vias ----------
console.log('Vias')
{
  const via = (kind: string, a: string, z: string, x: number) => `(via ${kind} (at ${x} 10) (size 0.5) (drill 0.2) (layers "${a}" "${z}") (net 1))`
  const b = load(via('', 'F.Cu', 'B.Cu', 1) + via('blind', 'F.Cu', 'In1.Cu', 3) + via('blind', 'In1.Cu', 'In2.Cu', 5) + via('micro', 'B.Cu', 'In2.Cu', 7) + via('blind', 'F.Cu', 'B.Cu', 9) + via('', 'F.Cu', 'In1.Cu', 11), { cu: CU4 })
  ok(JSON.stringify(b.vias.map(v => v.span ?? null)) === '[null,["F.Cu","In1.Cu"],["In1.Cu","In2.Cu"],["In2.Cu","B.Cu"],null,null]', `Spannen: durchgehend, Sackloch, verdeckt, Micro-Via, Sackloch über alles, ohne Artangabe → ${b.vias.map(v => v.span?.join('–') ?? 'durch').join(', ')}`)
  ok(viaLayers(b.vias[2], b.copperLayers).join() === 'In1.Cu,In2.Cu', 'verdecktes Via hat nur auf den Innenlagen Kupfer')
  const t = load('(via buried (at 5 5) (size 0.5) (drill 0.2) (layers "In1.Cu" "In2.Cu") (net "A"))', { v: V10, cu: CU4 })
  ok(t.vias[0].span?.join() === 'In1.Cu,In2.Cu', 'KiCad 10 nennt verdeckte Vias eigens')
}
{
  const open = (o: Opt, own = '') => { const v = load(`(via (at 5 5) (size 0.6) (drill 0.3) (layers "F.Cu" "B.Cu") ${own} (net 1))`, o).vias[0]; return `${v.tentTop === false ? 'o' : 'x'}${v.tentBottom === false ? 'o' : 'x'}` }
  const S = (t: string) => `(pad_to_mask_clearance 0) ${t}`
  ok(open({ v: V8 }) === 'xx', 'ohne Angabe sind Vias abgedeckt')
  ok(open({ v: V8, setup: S('(pcbplotparams (viasonmask false))') }) === 'xx' && open({ v: V8, setup: S('(pcbplotparams (viasonmask yes))') }) === 'oo' && open({ v: V5, setup: S('(pcbplotparams (viasonmask true))') }) === 'oo', 'vor KiCad 9 entscheidet der Haken bei den Fertigungsdaten (viasonmask)')
  const old = (t: string, own = '') => open({ v: V9, setup: S(`(tenting ${t})`) }, own)
  ok(old('front back') === 'xx' && old('front') === 'xo' && old('back') === 'ox' && old('none') === 'oo', `Vorgabe der Platine, alte Form: ${['front back', 'front', 'back', 'none'].map(t => old(t)).join(' ')} (x = abgedeckt)`)
  ok(old('none', '(tenting front back)') === 'xx' && old('none', '(tenting front)') === 'xo' && old('front back', '(tenting front)') === 'xx', 'alte Form am Via: Genanntes ist abgedeckt, der Rest wie die Platine')
  const neu = (t: string, own = '') => open({ v: 20250907, setup: S(`(tenting ${t})`) }, own)
  ok(neu('(front yes) (back no)') === 'xo' && neu('(front none) (back yes)') === 'ox', 'Vorgabe der Platine, neue Form')
  ok(neu('(front yes) (back yes)', '(tenting (front no) (back none))') === 'ox' && neu('(front no) (back no)', '(tenting (front yes) (back none))') === 'xo', 'neue Form am Via: yes, no, none = wie die Platine')
  const doubt = load('(via (at 5 5) (size 0.6) (drill 0.3) (layers "F.Cu" "B.Cu") (tenting none) (net 1))', { v: V9, setup: S('(tenting front back)') })
  ok(warned(doubt, /1 Via.*Lötstopp/), '„tenting none" am Via ist je nach KiCad-Fassung anders gemeint: Hinweis')
}
{
  const cls = '(net_class Default "" (clearance 0.2) (trace_width 0.25) (via_dia 0.8) (via_drill 0.4) (uvia_dia 0.3) (uvia_drill 0.12) (add_net A)) (net_class Last "" (clearance 0.2) (trace_width 0.5) (via_dia 1.2) (via_drill 0.7) (uvia_dia 0.3) (uvia_drill 0.15) (add_net B))'
  const b = load(cls + '(via (at 5 5) (size 0.8) (layers F.Cu B.Cu) (net 1)) (via (at 8 5) (size 1.2) (layers F.Cu B.Cu) (net 2)) (via (at 11 5) (size 0.8) (drill 0.3) (layers F.Cu B.Cu) (net 1)) (via micro (at 14 5) (size 0.3) (layers F.Cu In1.Cu) (net 2)) (via (at 17 5) (size 0.8) (drill 0.01) (layers F.Cu B.Cu) (net 1))', { v: V5, cu: '(0 F.Cu signal) (1 In1.Cu signal) (2 In2.Cu signal) (31 B.Cu signal)' })
  ok(b.vias.map(v => v.drill).join() === '0.4,0.7,0.3,0.15,0.01', `Via ohne Bohrungsangabe: die der Netzklasse, beim Micro-Via deren eigener Wert (${b.vias.map(v => v.drill).join()})`)
  ok(warned(b, /1 Via\(s\) haben in der Datei keine echte Bohrung/), 'Bohrung unter 0,05 mm wird gemeldet')
}
{
  const b = load('(via (at 5 5) (size 0.8) (drill 0.3) (layers "F.Cu" "B.Cu") (padstack (mode front_inner_back) (layer "Inner" (size 0.5)) (layer "B.Cu" (size 0.6))) (net 1)) (via (at 9 5) (size 0.8) (drill 0.3) (layers "F.Cu" "B.Cu") (remove_unused_layers yes) (keep_end_layers yes) (net 1)) (segment (start 9 5) (end 9 9) (width 0.3) (layer "In2.Cu") (net 1))', { v: V9, cu: CU4 })
  ok(b.vias[0].d === 0.5 && warned(b, /1 Via\(s\) haben je Lage einen anderen Durchmesser/), 'Durchmesser je Lage: der kleinste gilt, mit Hinweis')
  ok(b.vias[1].bare?.join() === 'In1.Cu', `Ring fehlt nur, wo nichts anschließt (${b.vias[1].bare?.join()})`)
}

// ---------- Kupferflächen ----------
console.log('Kupferflächen')
const box = (x0: number, y0: number, x1: number, y1: number) => `(pts (xy ${x0} ${y0}) (xy ${x1} ${y0}) (xy ${x1} ${y1}) (xy ${x0} ${y1}))`
const zone = (net: string, more: string, layers = '(layer "F.Cu")') => `(zone (net ${net}) (net_name "${['', 'A', 'B', 'GND'][+net]}") ${layers} (hatch edge 0.5) ${more})`
{
  const b = load(zone('3', `(priority 4) (connect_pads (clearance 0.3)) (min_thickness 0.2) (filled_areas_thickness no) (fill (thermal_gap 0.35) (thermal_bridge_width 0.45) (island_removal_mode 1)) (polygon ${box(10, 10, 40, 30)}) (polygon ${box(20, 15, 30, 25)})`)), q = b.pours![0]
  ok(near(area(q.outline), 600 - 100), `Aussparung im Umriss gehört zur Fläche (${area(q.outline)} mm²)`)
  ok(q.priority === 4 && near(q.clearance, 0.3) && near(q.minWidth, 0.2) && near(q.thermalGap, 0.35) && near(q.spokeWidth, 0.45) && q.connect === 'relief' && q.connectSmd === undefined, 'Rang, Abstand, Mindestbreite und Wärmefalle')
  const z = b.zones[0], fill = z.polys.reduce((s, p, i) => s + area(p) - (z.holes?.[i] ?? []).reduce((h, l) => h + area(l), 0), 0)
  ok(z.filled && z.pour === 0 && near(fill, 500, 0.5) && warned(b, /1 Kupferfläche\(n\) waren in der Datei nicht gefüllt/), `nicht gefüllte Fläche wird gefüllt und genannt (${fill.toFixed(1)} mm²)`)
}
{
  // Vor KiCad 6 (und ohne „filled_areas_thickness no") steht die Füllung um die halbe Mindestbreite verkleinert in der Datei
  const f = (v: number, extra = '') => load(zone('3', `(connect_pads (clearance 0.3)) (min_thickness 0.2) ${extra} (fill yes (thermal_gap 0.5) (thermal_bridge_width 0.5)) (polygon ${box(10, 10, 20, 20)}) (filled_polygon ${box(11.1, 11.1, 18.9, 18.9)})`), { v }).zones[0]
  ok(near(area(f(V5).polys[0]), 64 - (4 - Math.PI) * 0.01, 2e-3), `alte Füllung wächst um die halbe Strichbreite (${area(f(V5).polys[0]).toFixed(3)} mm², gerechnet 63,991)`)
  ok(near(area(f(20211014, '(filled_areas_thickness no)').polys[0]), 7.8 * 7.8) && near(area(f(20250210).polys[0]), 7.8 * 7.8), 'neue Füllung bleibt, wie sie ist')
  const s = load(zone('3', '(connect_pads (clearance 0.3)) (min_thickness 0.25) (fill yes (mode segment)) (polygon ' + box(0.5, 0.5, 10, 10) + ') (fill_segments (pts (xy 1 1) (xy 5 1)) (pts (xy 1 1.15) (xy 5 1.15)))'), { v: 4 }).zones[0]
  ok(s.polys.length === 1 && near(area(s.polys[0]), 4 * 0.4 + 0.25 * 0.15 + Math.PI * 0.015625, 0.02), `Füllung aus Strichen wird eine Fläche (${s.polys.map(p => area(p).toFixed(3)).join('+')} mm²)`)
}
{
  const p = (fill: string, conn = '') => load(zone('3', `(connect_pads ${conn} (clearance 0.3)) (min_thickness 0.2) (filled_areas_thickness no) (fill yes ${fill}) (polygon ${box(10, 10, 40, 30)}) (filled_polygon (layer "F.Cu") ${box(10, 10, 40, 30)})`)).pours![0]
  ok(p('').removeIslands && p('').islandMin === undefined && !p('(island_removal_mode 1)').removeIslands && p('(island_removal_mode 2) (island_area_min 5)').islandMin === 5, 'Inseln: immer entfernen, nie, nur unter einer Mindestfläche')
  ok(['yes', 'no', 'thru_hole_only', ''].map(c => { const q = p('', c); return q.connect + (q.connectSmd ? '/' + q.connectSmd : '') }).join() === 'solid,none,relief/solid,relief', 'Anbindung: voll, keine, Wärmefalle nur an Durchsteckpads, Wärmefalle')
}
{
  // zwei Lagen, je Lage eine Füllung; Umriss mit Bogen
  const b = load(zone('3', `(connect_pads (clearance 0.3)) (min_thickness 0.2) (filled_areas_thickness no) (fill yes) (polygon (pts (xy 10 10) (xy 20 10) (arc (start 20 10) (mid 25 15) (end 20 20)) (xy 10 20))) (filled_polygon (layer "F.Cu") ${box(10, 10, 20, 20)}) (filled_polygon (layer "B.Cu") ${box(10, 10, 15, 20)}) (filled_polygon (layer "B.Cu") ${box(16, 10, 18, 20)})`, '(layers "F.Cu" "B.Cu")'))
  ok(b.pours!.length === 2 && b.pours!.map(p => p.layer).join() === 'F.Cu,B.Cu' && b.zones.find(z => z.layer === 'B.Cu')!.polys.length === 2 && b.zones.find(z => z.layer === 'F.Cu')!.pour === 0, 'eine Fläche auf zwei Lagen wird je Lage eine')
  ok(near(area(b.pours![0].outline), 100 + Math.PI * 12.5, 0.05), `Bogen im Umriss (${area(b.pours![0].outline).toFixed(2)} mm², gerechnet 139,27)`)
}
{
  // „fill yes" ohne Füllflächen: Die Fläche war gefüllt, es blieb nur nichts übrig (alles Inseln). Dann nicht neu füllen.
  const blank = zone('3', `(connect_pads (clearance 0.3)) (min_thickness 0.2) (filled_areas_thickness no) (fill yes (thermal_gap 0.5) (thermal_bridge_width 0.5) (island_removal_mode 1)) (polygon ${box(10, 10, 40, 30)})`)
  const b = load(blank + zone('1', `(connect_pads (clearance 0.3)) (min_thickness 0.2) (filled_areas_thickness no) (fill yes) (polygon ${box(50, 10, 60, 30)}) (filled_polygon (layer "F.Cu") ${box(50, 10, 60, 30)})`)), c = load(blank)
  ok(b.pours!.length === 2 && b.zones.length === 1 && !warned(b, /nicht gefüllt/), `leer gefüllte Fläche bleibt leer (${b.zones.length} Füllung)`)
  ok(c.zones.length === 1 && warned(c, /1 Kupferfläche\(n\) waren in der Datei nicht gefüllt/), 'hat in der ganzen Datei keine Fläche eine Füllung, wird gefüllt')
}
{
  const b = load(`(zone (net 1) (net_name "A") (layer "F.Cu") (attr (teardrop (type padvia))) (connect_pads yes (clearance 0)) (min_thickness 0.0254) (filled_areas_thickness no) (fill yes) (polygon ${box(1, 1, 2, 2)}) (filled_polygon (layer "F.Cu") ${box(1, 1, 2, 2)}))
    (zone (net 0) (net_name "") (layer "F.SilkS") (hatch edge 0.5) (connect_pads (clearance 0.5)) (min_thickness 0.2) (filled_areas_thickness no) (fill yes) (polygon ${box(50, 50, 60, 60)}) (filled_polygon (layer "F.SilkS") ${box(51, 51, 59, 59)}))`)
  ok(b.zones.length === 1 && b.zones[0].tear === true && b.zones[0].pour === undefined && !b.pours, 'Teardrop: Kupfer ohne Flächenvorgabe')
  const g = b.graphics.find(x => x.layer === 'F.SilkS')
  ok(g?.shape.t === 'poly' && g.shape.fill && near(area(g.shape.pts), 64), 'Fläche im Bestückungsdruck wird Zeichnung')
}
{
  const ko = (a: string, l = '(layers "F&B.Cu")', poly = box(10, 10, 20, 20)) => `(zone (net 0) (net_name "") ${l} (hatch edge 0.5) (connect_pads (clearance 0)) (min_thickness 0.25) (keepout ${a}) (fill (thermal_gap 0.5) (thermal_bridge_width 0.5)) (polygon ${poly}))`
  const b = load(ko('(tracks not_allowed) (vias allowed) (pads allowed) (copperpour not_allowed) (footprints allowed)') + ko('(tracks allowed) (vias not_allowed) (pads not_allowed) (copperpour allowed) (footprints not_allowed)', '(layer "F.Cu")') + ko('(tracks allowed) (vias allowed) (pads allowed) (copperpour allowed) (footprints allowed)') + ko('(tracks not_allowed) (vias not_allowed) (copperpour allowed)', '(layer "B.Cu")'), { cu: CU4 }), c = b.pourCutouts!
  ok(c.map(k => k.layer + ':' + k.bans!.join('+')).join() === 'F.Cu:track+pour,B.Cu:track+pour,F.Cu:via+pad+part,B.Cu:track+via', `Sperrflächen nennen jedes Verbot einzeln (${c.map(k => k.layer + ':' + k.bans!.join('+')).join()})`)
  // Sperrfläche im Bauteil: Die Koordinaten stehen dort schon in Platinenkoordinaten
  const f = load(part('(pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu"))' + ko('(tracks not_allowed) (vias not_allowed) (pads not_allowed) (copperpour not_allowed) (footprints not_allowed)', '(layers "*.Cu")', box(48, 30, 60, 35)), '50 40 90'), { cu: CU4 })
  ok(f.pourCutouts?.length === 1 && f.pourCutouts[0].layer === '*' && f.pourCutouts.every(k => sameLoop(k.poly, [[48, 30], [60, 30], [60, 35], [48, 35]])), `Sperrfläche im gedrehten Bauteil bleibt an ihrer Stelle (${f.pourCutouts?.[0].poly.map(show).join(' ')})`)
  ok(f.pourCutouts!.every(k => k.part === 'U1'), 'und weiß, zu welchem Bauteil sie gehört')
}

// ---------- Zeichnungen ----------
console.log('Zeichnungen')
{
  const g = (s: string, o: Opt = {}) => load(s, o).graphics.filter(x => x.layer !== 'Edge.Cuts').map(x => x.shape)
  const L = '(layer "F.SilkS")', st = '(stroke (width 0.2) (type solid))'
  // Bogen alt: Mitte, Anfang, Winkel im Uhrzeigersinn. Mitte (10|10), Anfang rechts (15|10), 90° → unten (10|15)
  const a = g('(gr_arc (start 10 10) (end 15 10) (angle 90) (layer F.SilkS) (width 0.2))', { v: V5 })[0] as Extract<Shape, { t: 'arc' }>
  ok(a.t === 'arc' && at(a.a, 15, 10) && at(a.m, 10 + 5 * Math.SQRT1_2, 10 + 5 * Math.SQRT1_2) && at(a.b, 10, 15), `Bogen bis KiCad 5: ${show(a.a)} → ${show(a.m)} → ${show(a.b)}`)
  const n = g(`(gr_arc (start 1 1) (mid 2 0) (end 3 1) ${st} ${L})`)[0]
  ok(n.t === 'arc' && at(n.m, 2, 0), 'Bogen seit KiCad 6 über drei Punkte')
  // Bézier von (0|0) nach (3|0) mit den Stützpunkten (1|2) und (2|2): Scheitel bei t = 0,5 → (1,5 | 1,5)
  const c = g(`(gr_curve (pts (xy 0 0) (xy 1 2) (xy 2 2) (xy 3 0)) ${st} ${L})`) as Extract<Shape, { t: 'line' }>[], top = c.reduce((m, s) => s.b.y > m.y ? s.b : m, { x: 0, y: 0 })
  ok(c.length > 4 && at(c[0].a, 0, 0) && at(c[c.length - 1].b, 3, 0) && near(top.y, 1.5, 0.01) && near(top.x, 1.5, 0.2), `Bézierkurve: ${c.length} Stücke, Scheitel ${show(top)}`)
  const fill = (s: string, o: Opt = {}) => { const x = g(s, o)[0]; return x.t === 'poly' || x.t === 'circle' ? x.fill : undefined }
  ok(fill(`(gr_rect (start 1 1) (end 5 3) ${st} (fill none) ${L})`) === false && fill(`(gr_rect (start 1 1) (end 5 3) ${st} (fill solid) ${L})`) === true && fill(`(gr_rect (start 1 1) (end 5 3) ${st} (fill yes) ${L})`) === true && fill(`(gr_circle (center 1 1) (end 5 3) ${st} (fill no) ${L})`) === false, 'Füllung none/solid/yes/no')
  ok(fill(`(gr_poly (pts (xy 1 1) (xy 5 1) (xy 5 5)) (layer F.SilkS) (width 0.1))`, { v: V5 }) === true && fill('(gr_circle (center 1 1) (end 2 1) (layer F.SilkS) (width 0))', { v: V5 }) === true && fill('(gr_circle (center 1 1) (end 2 1) (layer F.SilkS) (width 0.1))', { v: V5 }) === false, 'ohne Angabe: Vielecke gefüllt, Kreis nur bei Strichbreite 0')
  ok(g(`(gr_circle (center 1 1) (end 5 3) (stroke (width 0) (type solid)) (fill none) ${L})`)[0].w === 0.1, 'ungefüllte Form ohne Strichbreite bekommt 0,1 mm')
  const r = g(`(gr_rect (start 0 0) (end 10 6) (stroke (width 0) (type solid)) (fill solid) (radius 2) ${L})`)[0]
  ok(r.t === 'poly' && near(area(r.pts), 60 - (4 - Math.PI) * 4, 0.05), `Rechteck mit runden Ecken (${r.t === 'poly' ? area(r.pts).toFixed(2) : ''} mm², gerechnet 56,57)`)
}
{
  // Kupferformen mit Netz: Linie und Bogen sind Leiterbahnen, der Rest feste Kupferflächen
  const st = (w: number) => `(stroke (width ${w}) (type solid))`
  const b = load(`(gr_line (start 1 1) (end 9 1) ${st(0.5)} (layer "F.Cu") (net 1)) (gr_arc (start 1 5) (mid 2 4) (end 3 5) ${st(0.4)} (layer "B.Cu") (net 2)) (gr_poly (pts (xy 20 20) (xy 30 20) (xy 30 30) (xy 20 30)) ${st(0)} (fill solid) (layer "F.Cu") (net 3)) (gr_rect (start 40 20) (end 50 30) ${st(1)} (fill none) (layer "F.Cu") (net 3)) (gr_line (start 1 9) (end 9 9) ${st(0.5)} (layer "F.Cu"))`)
  ok(b.tracks.length === 2 && b.tracks[0].net === 1 && b.tracks[0].w === 0.5 && b.tracks[1].layer === 'B.Cu' && !!b.tracks[1].m, 'Linie und Bogen mit Netz sind Leiterbahnen')
  ok(b.zones.length === 2 && b.zones.every(z => z.net === 3 && z.filled && z.pour === undefined) && near(area(b.zones[0].polys[0]), 100) && near(area(b.zones[1].polys[0]), 11 * 11 - 81 - (4 - Math.PI) * 0.25, 0.05), `Vieleck und Rahmen sind festes Kupfer (${b.zones.map(z => area(z.polys[0]).toFixed(2)).join(' / ')} mm²)`)
  ok(b.graphics.filter(g => g.layer === 'F.Cu').length === 1, 'Linie ohne Netz bleibt Zeichnung')
}
{
  // Leiterbahn und Kupferform mit Fenster im Lötstopp: Ohne eigenen Rand gilt der der Platine
  const setup = '(pad_to_mask_clearance 0.05)', w = (b: Board) => b.graphics.filter(g => g.layer.endsWith('.Mask')).map(g => +g.shape.w.toFixed(4)).join()
  const b = load('(segment (start 1 1) (end 9 1) (width 1) (layers "F.Cu" "F.Mask") (net 1)) (segment (start 1 3) (end 9 3) (width 1) (layers "F.Cu" "F.Mask") (solder_mask_margin 0.2) (net 1)) (segment (start 1 5) (end 9 5) (width 1) (layers "F.Cu" "F.Mask") (solder_mask_margin 0) (net 1)) (gr_line (start 1 7) (end 9 7) (stroke (width 1) (type solid)) (layers "F.Cu" "F.Mask") (net 1)) (gr_line (start 1 9) (end 9 9) (stroke (width 1) (type solid)) (layer "F.Mask"))', { v: V9, setup })
  ok(b.tracks.length === 4 && w(b) === '1.1,1.4,1,1.1,1', `Fenster im Lötstopp: Breite ${w(b)} mm (1,1 mit dem Rand der Platine, 1,4 mit eigenem, 1 ohne Rand, 1,1 Kupferform, 1 reine Lackzeichnung)`)
  const f = load(part('(pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu")) (fp_line (start 0 5) (end 5 5) (stroke (width 1) (type solid)) (layers "F.Cu" "F.Mask") (solder_mask_margin 0.1))'), { v: V9, setup }).footprints[0].graphics.find(g => g.layer === 'F.Mask')
  ok(near(f?.shape.w, 1.2), `Kupferform im Bauteil: Fenster ${f?.shape.w} mm breit`)
}
{
  const b = load('(gr_line (start 0 0) (end 20 0) (layer "Edge.Cuts") (width 0.1)) (gr_line (start 20 0) (end 20 10) (layer "Edge.Cuts") (width 0.1)) (gr_line (start 20 10) (end 0 10) (layer "Edge.Cuts") (width 0.1)) (gr_line (start 0 10) (end 0 0) (layer "Edge.Cuts") (width 0.1))' + part('(pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu")) (fp_circle (center 0 0) (end 2 0) (stroke (width 0.1) (type solid)) (fill none) (layer "Edge.Cuts"))', '10 5 30') + '(gr_circle (center 50 50) (end 53 50) (stroke (width 0.1) (type solid)) (fill none) (layer "Edge.Cuts"))', { bare: true })
  ok(b.outline.length === 2 && near(area(b.outline[0]), 200) && near(area(b.outline[1]), Math.PI * 4, 0.02), `Ausschnitt aus dem Bauteil gehört zur Kontur (${b.outline.map(l => area(l).toFixed(2)).join(' − ')} mm²)`)
  ok(warned(b, /1 weitere geschlossene Kontur/), 'zweite Platine im Blatt wird genannt')
  const e = load(part('(pad "1" smd rect (at 0 0) (size 2 2) (layers "F.Cu"))', '30 20'), { bare: true })
  ok(warned(e, /Keine geschlossene Platinenkontur/) && near(e.bbox.minX, 27) && near(e.bbox.maxY, 23), 'ohne Kontur: Rechteck 2 mm um alles, mit Hinweis')
}

// ---------- Texte ----------
console.log('Texte')
const txt = (s: string, layer = '"F.SilkS"', eff = '(effects (font (size 1 1) (thickness 0.15)))', pos = '10 20', more = '') => `(gr_text "${s}" (at ${pos}) (layer ${layer}) ${more} ${eff})`
const first = (s: string, o: Opt = {}): TextItem => load(s, o).texts[0]
{
  // Die Großbuchstaben der KiCad-Schrift reichen von 20/21 über bis 1/21 unter die Schreiblinie. Diese liegt um
  // 1 · Höhe − 0,052 · Strichbreite unter dem Bezugspunkt, mittig um 0,585 · Höhe, unten um 1,17 · Höhe höher.
  const H = (just: string) => { const t = first(txt('H', undefined, `(effects (font (size 2 2) (thickness 0.3)) ${just})`)), y = textStrokes(t).lines.flat().map(p => p.y); return [Math.min(...y), Math.max(...y)] }
  const want = (up: number) => { const base = 20 + 2 - 0.052 * 0.3 - up * 2; return [base - 2 * 20 / 21, base + 2 / 21] }
  for (const [name, j, up] of [['oben', '(justify top)', 0], ['mittig', '', 0.585], ['unten', '(justify bottom)', 1.17]] as const) { const h = H(j), w = want(up); ok(near(h[0], w[0], 0.01) && near(h[1], w[1], 0.01), `Ausrichtung ${name}: „H" von ${h[0].toFixed(3)} bis ${h[1].toFixed(3)} mm (KiCad ${w[0].toFixed(3)} bis ${w[1].toFixed(3)})`) }
  const l = first(txt('H', undefined, '(effects (font (size 1 1) (thickness 0.15)) (justify left))')), r = first(txt('H', undefined, '(effects (font (size 1 1) (thickness 0.15)) (justify right))')), m = first(txt('H', '"B.SilkS"', '(effects (font (size 1 1) (thickness 0.15)) (justify left mirror))'))
  ok(near(l.at.x - 10, 0.15 / 1.52) && near(10 - r.at.x, 0.15 / 1.52) && near(10 - m.at.x, 0.15 / 1.52) && m.mirror && m.justify === 'left', 'links und rechts rückt die Schrift um 0,66 Strichbreiten ein, gespiegelt zur anderen Seite')
  const two = first(txt('H\\nH')), y = textStrokes(two).lines.flat().map(p => p.y)
  ok(near(Math.max(...y) - Math.min(...y), 1 + 1.61, 0.01) && near((Math.max(...y) + Math.min(...y)) / 2, 20 + 0.415 - 0.0078 - 9.5 / 21, 0.01), `zweizeilig: Zeilenabstand 1,61, Block bleibt mittig (${(Math.max(...y) - Math.min(...y)).toFixed(3)} mm hoch)`)
}
{
  const f = (font: string, just = '') => first(txt('Ab', undefined, `(effects (font ${font}) ${just})`))
  ok(f('(size 2 1) (thickness 0.1)').size === 2 && f('(size 2 1) (thickness 0.1)').wscale === 0.5, 'Höhe und Breite getrennt')
  ok(near(f('(size 1 1)').thickness, 0.125) && near(f('(size 1 1) (bold yes)').thickness, 0.2) && near(f('(size 1 1) (thickness 0.9)').thickness, 0.25), 'Strichbreite ohne Angabe 1/8 (fett 1/5) der Höhe, höchstens 1/4')
  ok(f('(size 1 1) (thickness 0.15) (italic yes)').italic === true && f('(size 1 1) (thickness 0.15) italic').italic === true && f('(size 1 1) (thickness 0.15) (italic no)').italic === undefined, 'kursiv in alter und neuer Schreibweise')
  ok(near(first(txt('a\\nb', undefined, '(effects (font (size 1 1) (line_spacing 1.5) (thickness 0.15)))')).pitch, 1.61 * 1.5, 0.001), 'Zeilenabstand')
  ok(first(txt('X', undefined, '')).size === 1.524, 'ohne Schriftgröße gelten 1,524 mm (60 mil)')
  const k = first(txt('NEG', '"F.SilkS" knockout'))
  ok(k.knockout !== undefined && k.layer === 'F.SilkS' && textStrokes(k).areas.length > 0, 'Negativschrift')
}
{
  const say = (s: string, v: number) => first(txt(s, undefined, undefined, undefined), { v }).text
  const bars = importKicadPcb(`(kicad_pcb (version 20171130) (host pcbnew 5) (general (thickness 1.6)) (layers (0 F.Cu signal) (31 B.Cu signal) (44 Edge.Cuts user)) (net 0 "") (net 1 ~RESET) (net_class Reset "" (clearance 0.3) (trace_width 0.25) (via_dia 0.8) (via_drill 0.4) (add_net ~RESET)) (gr_line (start 0 0) (end 9 0) (layer Edge.Cuts) (width 0.1)) (gr_line (start 9 0) (end 9 9) (layer Edge.Cuts) (width 0.1)) (gr_line (start 9 9) (end 0 0) (layer Edge.Cuts) (width 0.1)) (module Lib:R (layer F.Cu) (at 5 3) (pad 1 smd rect (at 0 0) (size 1 1) (layers F.Cu) (net 1 ~RESET))))`)
  ok(bars.nets[1] === '~{RESET}' && bars.footprints[0].pads[0].net === 1 && bars.rules?.classes[0]?.nets[0] === '~{RESET}', `auch in Netznamen, samt Netzklasse (${bars.nets[1]})`)
  ok(say('~RESET', V5) === '~{RESET}' && say('~CS~/EN', V5) === '~{CS}/EN' && say('~A B', V5) === '~{A} B' && say('A~~B', V5) === 'A~B' && say('~', V5) === '~', `Überstrich bis KiCad 5: ${['~RESET', '~CS~/EN', '~A B', 'A~~B'].map(s => say(s, V5)).join(' · ')}`)
  ok(say('~{RST} ~x', V8) === '~{RST} ~x', 'seit KiCad 6 nur noch ~{…}')
  ok(say('5V{slash}3V3 {dblquote}a{dblquote}', V8) === '5V/3V3 "a"' && say('${UNBEKANNT}', V8) === '${UNBEKANNT}', 'Umschreibungen werden aufgelöst, Unbekanntes bleibt sichtbar')
  const b = importKicadPcb(file('(title_block (title "Netzteil") (rev "B") (comment 1 "Prüfling")) (property "SERIE" "S-${REVISION}")' + txt('${TITLE} ${REVISION} ${COMMENT1} ${SERIE} ${KUNDE} ${LAYER}')), 'test', { project: '{"board":{},"text_variables":{"KUNDE":"Muster GmbH"}}' })
  ok(b.texts[0].text === 'Netzteil B Prüfling S-B Muster GmbH F.SilkS', `Textvariablen: ${b.texts[0].text}`)
  ok(first(txt('Immer da', undefined, '(effects (font (size 1 1) (thickness 0.15)) hide)'), { v: V5 })?.text === 'Immer da', 'Texte der Platine sind immer sichtbar, auch mit „hide" (so hält es KiCad)')
}
{
  // Bauteiltexte: Lage relativ, Winkel absolut; ohne „unlocked" nie über Kopf
  const F = (pos: string, more = '', rot = '0') => { const t = load(`(footprint "L:X" (layer "F.Cu") (at 50 40 ${rot}) (property "Reference" "R7" (at 0 0 0) (layer "F.Fab") (hide yes) (effects (font (size 1 1) (thickness 0.15)))) (property "Value" "4k7" (at 0 0 0) (layer "F.Fab") (hide yes) (effects (font (size 1 1) (thickness 0.15)))) (property "MPN" "ABC-1" (at 0 0 0) (layer "F.Fab") (hide yes) (effects (font (size 1 1) (thickness 0.15)))) (fp_text user "\${REFERENCE}|%R|%V|\${MPN}|\${FOOTPRINT_NAME}" (at ${pos}) ${more} (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15)))) (pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu")))`).footprints[0].texts; return t[0] }
  ok(F('0 0').text === 'R7|R7|4k7|ABC-1|X' && load(part('(pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu"))')).footprints[0].texts.length === 0, `Bauteil-Variablen: ${F('0 0').text}; ausgeblendete Felder erscheinen nicht`)
  const t = F('0 -3 90', '', '90')
  ok(near(t.rot, 90) && near(t.at.x, 50 - 3 - 0.037 - 0.0078, 1e-3) && near(t.at.y, 40, 1e-3), `Lage dreht mit dem Bauteil, der Winkel nicht (${show(t.at)}, ${t.rot}°)`)
  ok([['180', 0], ['270', 90], ['-90', 90], ['90', 90], ['135', -45]].every(([a, w]) => near(F(`0 0 ${a}`).rot, w as number)), 'Lesbarkeit: 180 → 0, 270 → 90, −90 → 90, 90 bleibt, 135 → −45')
  ok(near(F('0 0 180', '(unlocked yes)').rot, 180) && near(F('0 0 180 unlocked').rot, 180) && near(first(txt('x', undefined, undefined, '1 1 180')).rot, 180), 'mit „unlocked" und bei Texten der Platine bleibt der Winkel')
  const old = load('(module L:X (layer F.Cu) (at 50 40) (fp_text reference R1 (at 0 0) (layer F.SilkS) hide (effects (font (size 1 1) (thickness 0.15)))) (fp_text value 10%V (at 0 2) (layer F.Fab) (effects (font (size 1 1) (thickness 0.15)))) (pad 1 smd rect (at 0 0) (size 1 1) (layers F.Cu)))', { v: V5 }).footprints[0]
  ok(old.ref === 'R1' && old.texts.length === 1 && old.value === '10%V', 'KiCad 5: Bezeichner und Wert aus fp_text, „hide" als bloßes Wort')
  const p = load('(footprint "L:X" (layer "F.Cu") (at 50 40) (property "Reference" "R1" (at 0 -2 0) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15)))) (property "Toleranz" "5%R" (at 0 2 0) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15)))))').footprints[0]
  ok(p.texts.map(x => x.text).join('|') === 'R1|5%R', `sichtbare Felder stehen im Druck, %R gilt nur in alten Texten (${p.texts.map(x => x.text).join('|')})`)
}
{
  // Umrisse einer TrueType-Schrift: absolute Koordinaten, zweite Punktliste = Loch im Buchstaben
  const cache = '(render_cache "O" 90 (polygon (pts (xy 10 20) (xy 10 18) (xy 12 18) (xy 12 20)) (pts (xy 10.5 19.5) (xy 10.5 18.5) (xy 11.5 18.5) (xy 11.5 19.5))))'
  const t = first(txt('O', undefined, '(effects (font (face "Arial") (size 2 2) (thickness 0.3)))', '11 19 90', cache)), a = textStrokes(t).areas
  ok(a.length === 1 && near(area(a[0]), 4 - 1) && Math.min(...a[0].map(p => p.x)) === 10 && near(Math.max(...a[0].map(p => p.y)), 20) && t.glyphs?.face === 'Arial', `Umrisse liegen genau an ihrer Stelle (${a.map(l => area(l).toFixed(2)).join()} mm²)`)
  ok(!first(txt('Neu', undefined, undefined, '11 19 90', cache)).glyphs, 'passt der Text nicht zu den Umrissen, gelten sie nicht')
}
{
  // Textkasten: 20 × 10 mm, Rand 1 mm, links oben
  const tb = (s: string, more: string, o: Opt = {}) => load(`(gr_text_box "${s}" (start 10 10) (end 30 20) ${more} (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15)) (justify left top)))`, o)
  const b = tb('Hallo', '(margins 1 1 1 1) (border yes) (stroke (width 0.2) (type solid))'), lines = (x: Board) => x.graphics.filter(g => g.layer === 'F.SilkS').length
  ok(lines(b) === 4 && near(b.texts[0].at.x, 11 + 0.15 / 1.52, 1e-3) && near(b.texts[0].at.y, 11 + 0.048 - 0.0078, 2e-3), `Textkasten: Rahmen aus ${lines(b)} Linien, Text innen bei ${show(b.texts[0].at)}`)
  ok(lines(tb('Hallo', '(margins 1 1 1 1) (border no) (stroke (width 0.2) (type solid))')) === 0 && lines(tb('Hallo', '(stroke (width 0.2) (type solid))', { v: 20230410 })) === 4 && lines(tb('Hallo', '', { v: 20230410 })) === 0, 'Rahmen abschaltbar; vor 08/2023 zählt, ob eine Strichbreite angegeben ist')
  const long = tb('Achtung Netzspannung nur im spannungsfreien Zustand öffnen', '(margins 1 1 1 1) (border no)').texts[0]
  ok(long.text.includes('\n') && long.text.replace(/\n/g, ' ') === 'Achtung Netzspannung nur im spannungsfreien Zustand öffnen', `lange Texte brechen um: ${long.text.split('\n').length} Zeilen`)
  ok(tb('Neg', '(margins 1 1 1 1) (border no) (knockout yes)', { v: V10 }).texts[0].knockout !== undefined, 'Negativschrift im Textkasten (KiCad 10)')
  // schräg stehender Kasten: Ecken als Punktliste, Text um 90° gedreht
  const r = load('(gr_text_box "X" (pts (xy 10 30) (xy 10 10) (xy 20 10) (xy 20 30)) (angle 90) (margins 1 1 1 1) (layer "F.SilkS") (border no) (effects (font (size 1 1) (thickness 0.15)) (justify left top)))').texts[0]
  ok(near(r.rot, 90) && near(r.at.x, 11 + 0.04, 0.01) && near(r.at.y, 29 - 0.0987, 0.01), `gedrehter Kasten: Text bei ${show(r.at)}`)
  // Textkasten im gedrehten Bauteil: alles relativ zum Bauteil
  const f = load(part('(pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu")) (fp_text_box "Hi" (start 0 0) (end 10 4) (margins 1 1 1 1) (layer "F.SilkS") (border yes) (stroke (width 0.1) (type solid)) (effects (font (size 1 1) (thickness 0.15)) (justify left top)))', '50 40 90')).footprints[0]
  ok(f.graphics.length === 4 && near(f.texts[0].rot, 90) && near(f.texts[0].at.x, 51.04, 0.01) && near(f.texts[0].at.y, 39 - 0.0987, 0.01), `Textkasten im Bauteil dreht mit (${show(f.texts[0].at)})`)
}
{
  // Tabelle 2 × 2 (Spalten 10 mm, Zeilen 5 mm); unten eine Zelle über beide Spalten
  const cell = (s: string, x: number, y: number, x1: number, y1: number, span: string) => `(table_cell "${s}" (start ${x} ${y}) (end ${x1} ${y1}) (margins 0.5 0.5 0.5 0.5) (span ${span}) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15)) (justify left top)))`
  const tab = (more: string, cells = cell('A1', 10, 10, 20, 15, '1 1') + cell('B1', 20, 10, 30, 15, '1 1') + cell('unten', 10, 15, 30, 20, '2 1') + cell('', 20, 15, 30, 20, '0 0')) => load(`(table (column_count 2) (layer "F.SilkS") ${more} (column_widths 10 10) (row_heights 5 5) (cells ${cells}))`, { v: V9 })
  const st = '(stroke (width 0.2) (type solid))', full = tab(`(border (external yes) (header yes) ${st}) (separators (rows yes) (cols yes) (stroke (width 0.1) (type solid)))`), s = full.graphics.filter(g => g.layer === 'F.SilkS').map(g => g.shape as Extract<Shape, { t: 'line' }>)
  ok(full.texts.map(t => t.text).join() === 'A1,B1,unten', `Tabelle: Texte ${full.texts.map(t => t.text).join()}`)
  ok(s.filter(l => l.w === 0.2).length === 4 + 2 && s.filter(l => l.w === 0.1).length === 1, `Außenrahmen 4, Kopflinie 2, eine Spaltenlinie (${s.map(l => l.w).join()})`)
  ok(tab('(border (external no) (header no)) (separators (rows no) (cols no))').graphics.filter(g => g.layer === 'F.SilkS').length === 0 && tab('(border (external yes) (header no) (stroke (width -1) (type solid))) (separators (rows no) (cols no))').graphics.filter(g => g.layer === 'F.SilkS').length === 0, 'ohne Rahmen keine Linien, auch bei Strichbreite −1')
  // um 90° gedreht: Ecken als Punktliste
  const q = (s2: string, x: number, y: number) => `(table_cell "${s2}" (pts (xy ${x} ${y}) (xy ${x} ${y - 10}) (xy ${x + 5} ${y - 10}) (xy ${x + 5} ${y})) (angle 90) (margins 0.5 0.5 0.5 0.5) (span 1 1) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15)) (justify left top)))`
  const turned = tab(`(border (external yes) (header yes) ${st}) (separators (rows no) (cols no))`, q('A', 10, 40) + q('B', 10, 30) + q('C', 15, 40) + q('D', 15, 30)), g = turned.graphics.filter(x => x.layer === 'F.SilkS').map(x => x.shape as Extract<Shape, { t: 'line' }>), xs = g.flatMap(l => [l.a.x, l.b.x]), ys = g.flatMap(l => [l.a.y, l.b.y])
  ok(g.length === 6 && near(Math.min(...xs), 10) && near(Math.max(...xs), 20) && near(Math.min(...ys), 20) && near(Math.max(...ys), 40) && g.filter(l => near(l.a.x, 15) && near(l.b.x, 15)).length === 2, `gedrehte Tabelle: ${g.length} Linien, Rahmen ${Math.min(...xs).toFixed(1)}/${Math.min(...ys).toFixed(1)} bis ${Math.max(...xs).toFixed(1)}/${Math.max(...ys).toFixed(1)}`)
}
{
  // Bemaßungen
  const dim = (type: string, more: string, t = '(gr_text "20 mm" (at 20 3) (layer "Dwgs.User") (effects (font (size 1 1) (thickness 0.15))))') => `(dimension (type ${type}) (layer "Dwgs.User") ${more} (style (thickness 0.1) (arrow_length 1) (text_position_mode 0) (extension_height 0.5) (extension_offset 0.5)) ${t})`
  const lines = (b: Board) => [...b.graphics, ...b.footprints.flatMap(f => f.graphics)].filter(g => g.layer === 'Dwgs.User').map(g => g.shape as Extract<Shape, { t: 'line' }>)
  const has = (l: Extract<Shape, { t: 'line' }>[], x0: number, y0: number, x1: number, y1: number) => l.some(s => (at(s.a, x0, y0) && at(s.b, x1, y1)) || (at(s.b, x0, y0) && at(s.a, x1, y1)))
  // Strecke (10|10)–(30|10), Höhe −5 (nach oben): Maßlinie bei y = 5, Hilfslinien von y = 9,5 bis 4,5
  const a = load(dim('aligned', '(pts (xy 10 10) (xy 30 10)) (height -5)')), l = lines(a)
  ok(has(l, 10, 9.5, 10, 4.5) && has(l, 30, 9.5, 30, 4.5) && has(l, 10, 5, 30, 5) && l.length === 3 + 4 && a.texts[0].text === '20 mm', `Bemaßung: Hilfslinien, Maßlinie, zwei Pfeile (${l.length} Linien)`)
  ok(l.filter(s => at(s.a, 10, 5) && s.b.x > 10.5 && s.b.x < 11).length === 2, 'Pfeilspitzen zeigen nach außen, die Schenkel nach innen')
  const o = lines(load(dim('orthogonal', '(pts (xy 10 10) (xy 30 20)) (height 5) (orientation 1)')))
  ok(has(o, 15, 10, 15, 20), 'senkrechtes Maß zwischen versetzten Punkten')
  const old = lines(load('(dimension 20 (width 0.15) (layer Dwgs.User) (gr_text "20 mm" (at 20 3) (layer Dwgs.User) (effects (font (size 1 1) (thickness 0.15)))) (feature1 (pts (xy 10 10) (xy 10 4))) (feature2 (pts (xy 30 10) (xy 30 4))) (crossbar (pts (xy 10 5) (xy 30 5))) (arrow1a (pts (xy 30 5) (xy 29 5.5))) (arrow1b (pts (xy 30 5) (xy 29 4.5))) (arrow2a (pts (xy 10 5) (xy 11 5.5))) (arrow2b (pts (xy 10 5) (xy 11 4.5))))', { v: V5 }))
  ok(old.length === 7 && has(old, 10, 5, 30, 5), 'alte Bemaßung: alle Linien stehen in der Datei')
  // im Bauteil: Die Punkte stehen in Platinenkoordinaten, genau wie der Text
  const f = load(part('(pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu"))' + dim('aligned', '(pts (xy 60 30) (xy 80 30)) (height -5)', '(gr_text "20" (at 70 23) (layer "Dwgs.User") (effects (font (size 1 1) (thickness 0.15))))'), '50 40 90')), fl = lines(f), ft = f.footprints[0].texts.find(t => t.text === '20')
  ok(has(fl, 60, 25, 80, 25) && !!ft && near(ft.at.x, 70, 1e-3) && near(ft.at.y, 23 - 0.0448, 1e-3) && near(ft.rot, 0), `Bemaßung im gedrehten Bauteil bleibt an ihrer Stelle (Text ${show(ft?.at)})`)
  ok(near(f.footprints[0].localGraphics.find(g => g.layer === 'Dwgs.User')?.shape.w, 0.1), 'und gehört zum Bauteil')
}

// ---------- 3D-Modelle ----------
console.log('3D-Modelle')
{
  const m = (t: string, v = V8) => load(part('(pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu"))' + t), { v }).footprints[0].models[0]
  const old = m('(model a.wrl (at (xyz 0.1 0.2 0)) (scale (xyz 1 1 1)) (rotate (xyz 0 0 90)))', 4), neu = m('(model "a.step" (offset (xyz 1 2 3)) (scale (xyz 1 1 1)) (rotate (xyz 10 20 30)))')
  ok(near(old.offset[0], 2.54) && near(old.offset[1], 5.08) && old.rotate[2] === 90, `KiCad 4: Versatz in Zoll (${old.offset.map(v => +v.toFixed(3)).join('/')} mm)`)
  ok(neu.offset.join() === '1,2,3' && neu.rotate.join() === '10,20,30' && !neu.hide, 'seit KiCad 5 in Millimetern')
  ok(m('(model "a.step" hide (offset (xyz 0 0 0)))').hide === true && m('(model "a.step" (hide yes) (offset (xyz 0 0 0)))').hide === true && !m('(model "a.step" (hide no) (offset (xyz 0 0 0)))').hide, 'ausgeblendete Modelle in beiden Schreibweisen')
}
{
  // eingebettete Datei: Zstandard, Base64 zwischen senkrechten Strichen, über mehrere Zeilen; dazu die Prüfsumme
  const raw = Buffer.from('28b52ffd2008410000426f6172644c6162', 'hex'), b64 = raw.toString('base64'), sum = 'ABCDEF0123456789'
  const emb = `(embedded_fonts no) (embedded_files (file (name "teil.step") (type model) (data |${b64.slice(0, 10)}\n        ${b64.slice(10)}|) (checksum "${sum}")) (file (name "schrift.ttf") (type font) (data |${b64}|)))`
  const mdl = '(model "kicad-embed://teil.step" (offset (xyz 1 2 0.5)) (scale (xyz 1 1 1)) (rotate (xyz 0 0 90)))', pad = '(pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu"))'
  const t = load(part(pad + mdl, '50 40 90') + emb, { v: V9 }), u = load(part(pad + mdl, '50 40 90', '', 'B.Cu') + emb, { v: V9 }), M = t.models3d?.[0], N = u.models3d?.[0]
  ok(!!M && Buffer.from(t.stepData![M.key]).equals(raw) && M.sum === sum && M.ref === 'U1', 'eingebettete STEP-Datei mit Prüfsumme')
  // Versatz (1|2) mit y nach oben → (1|−2), um 90° gedreht → (−2|−1); unten gespiegelt (1|+2) → (2|−1)
  ok(at(M?.at, 48, 39) && M?.side === 'top' && near(M?.dz, 0.5) && M?.rz === -90 && M?.rot === 90, `Lage oben ${show(M?.at)}`)
  ok(at(N?.at, 52, 39) && N?.side === 'bottom', `Lage auf der Unterseite ${show(N?.at)}`)
  ok(!load(part(pad + mdl.replace('"kicad-embed', 'hide "kicad-embed').replace('(model hide "kicad-embed://teil.step"', '(model "kicad-embed://teil.step" (hide yes)')) + emb, { v: V9 }).models3d, 'ausgeblendetes Modell wird nicht gesetzt')
  const own = load(part(pad + mdl + emb), { v: V9 }).models3d?.[0]
  ok(own?.sum === sum, 'liegt die Datei nur im Bauteil, kommt sie samt Prüfsumme von dort')
}

// ---------- Lagenaufbau, Aussehen ----------
console.log('Lagenaufbau')
{
  const st = `(stackup (layer "F.SilkS" (type "Top Silk Screen")) (layer "F.Mask" (type "Top Solder Mask") (color "Blue") (thickness 0.01)) (layer "F.Cu" (type "copper") (thickness 0.07)) (layer "dielectric 1" (type "prepreg") (color "FR4") (thickness 0.1) (material "2116") (epsilon_r 4) (loss_tangent 0.02) addsublayer (thickness 0.1 locked) (material "FR4") (epsilon_r 5)) (layer "In1.Cu" (type "copper") (thickness 0.03)) (layer "dielectric 2" (type "core") (thickness 1) (material "FR4") (epsilon_r 4.6)) (layer "In2.Cu" (type "copper") (thickness 0.03)) (layer "dielectric 3" (type "prepreg") (thickness 0.2) (epsilon_r 4.2)) (layer "B.Cu" (type "copper") (thickness 0.07)) (layer "B.Mask" (type "Bottom Solder Mask") (color "Blue") (thickness 0.01)) (copper_finish "ENIG") (dielectric_constraints no))`
  const b = load('', { cu: CU4, setup: st + '(pad_to_mask_clearance 0)' }), d = b.stackup?.diel
  ok(d?.length === 3 && near(d[0].h, 0.2) && near(d[0].er, 0.2 / (0.1 / 4 + 0.1 / 5), 1e-3) && d[0].kind === 'prepreg' && d[1].kind === 'core' && near(d[1].h, 1), `Teilschichten in Reihe: ${d?.[0].h} mm, εr ${d?.[0].er} (gerechnet 4,444)`)
  ok(near(b.copperThickness['F.Cu'], 0.07) && near(b.copperThickness['In1.Cu'], 0.03) && b.look?.mask === 'blue' && b.look?.finish === 'enig', 'Kupferdicke je Lage, Lackfarbe, Oberfläche')
  const look = (c: string, f = 'None') => load('', { setup: `(stackup (layer "F.Mask" (type "Top Solder Mask") (color "${c}")) (layer "F.Cu" (type "copper") (thickness 0.035)) (layer "dielectric 1" (type "core") (thickness 1.51) (epsilon_r 4.5)) (layer "B.Cu" (type "copper") (thickness 0.035)) (copper_finish "${f}"))` }).look
  ok(look('#14141680')?.mask === 'black' && look('Not specified') === undefined && look('Red', 'HAL lead-free')?.finish === 'hasl', 'eigene Farbe (#rrggbbaa), keine Angabe, Zinn')
  ok(look('Not specified', 'None") (edge_plating yes) (x "')?.edgePlating === true && look('Red')?.edgePlating === undefined, 'Kantenmetallisierung aus dem Lagenaufbau')
  ok(load('', { cu: CU4 }).stackup === undefined, 'ohne Lagenaufbau in der Datei bleibt er offen')
}

// ---------- Bauteil-Merkmale ----------
console.log('Bauteile')
{
  const f = (attr: string, p: string, v = V8, more = '') => load(part(p, '50 40', attr + more), { v }).footprints[0]
  const smd = '(pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu"))', thru = '(pad "1" thru_hole circle (at 0 0) (size 2 2) (drill 1) (layers "*.Cu" "*.Mask"))'
  ok(f('(attr smd dnp)', smd).dnp && f('(attr smd exclude_from_bom)', smd).excludeFromBom && f('(attr smd exclude_from_pos_files)', smd).excludeFromPos, 'nicht bestücken, nicht in Stückliste, nicht in Bestückungsliste')
  const v = f('(attr virtual)', smd, V5); ok(v.excludeFromBom && v.excludeFromPos, 'KiCad 5: „virtual" gehört in keine Liste')
  ok(f('(attr through_hole)', smd).tht && !f('(attr smd)', thru).tht && f('', thru, V5).tht && !f('', smd, V5).tht, 'SMD oder Durchsteck: Angabe, sonst nach den Pads')
  const tie = '(pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu") (net 1 "A")) (pad "2" smd rect (at 1 0) (size 1 1) (layers "F.Cu") (net 2 "B"))'
  ok(f('(net_tie_pad_groups "1, 2")', tie).netTie === true && f('(tags "net tie")', tie, 20220815).netTie === true && !f('(tags "net tie")', tie, 20220818).netTie, 'Netzbrücke: eigene Angabe, bis 08/2022 über das Suchwort')
  const role = (prop: string) => f('', `(pad "1" smd circle (at 0 0) (size 1 1) (layers "F.Cu" "F.Mask") (property ${prop}))`).role
  ok(role('pad_prop_fiducial_glob') === 'fiducial' && role('pad_prop_testpoint') === 'test' && role('pad_prop_bga') === undefined, 'Passermarke und Prüfpunkt aus der Pad-Eigenschaft')
}

// ---------- Neufüllen mit den gelesenen Vorgaben ----------
console.log('Neufüllen')
{
  // Durchsteckpad voll angebunden, SMD-Pad mit Wärmefalle: Das Pad geht der Fläche vor
  const b = load(part('(pad "1" thru_hole circle (at 0 0) (size 2 2) (drill 1) (layers "*.Cu" "*.Mask") (net 3 "GND") (zone_connect 2)) (pad "2" smd rect (at 10 0) (size 2 2) (layers "F.Cu") (net 3 "GND")) (pad "3" smd rect (at 20 0) (size 2 2) (layers "F.Cu") (net 3 "GND") (zone_connect 0)) (pad "4" smd rect (at 30 0) (size 2 2) (layers "F.Cu") (net 1 "A") (clearance 1))', '30 40')
    + zone('3', `(connect_pads (clearance 0.2)) (min_thickness 0.2) (filled_areas_thickness no) (fill (thermal_gap 0.5) (thermal_bridge_width 0.5)) (polygon ${box(20, 30, 70, 50)}) (polygon ${box(40, 44, 50, 48)})`))
  const z = refillZones(b).board.zones[0], inside = (x: number, y: number) => z.polys.some((p, i) => pointInPoly(x, y, p) && !(z.holes?.[i] ?? []).some(h => pointInPoly(x, y, h)))
  ok(inside(31.2, 40.8), 'Pad 1 voll angebunden')
  ok(!inside(41.3, 41.3) && inside(41.3, 40), 'Pad 2 mit Wärmefalle: Ecke frei, Steg da')
  ok(!inside(51.15, 40) && inside(51.5, 40), 'Pad 3 nicht angebunden, Abstand bleibt')
  ok(!inside(61.9, 40) && inside(62.2, 40), 'Pad 4: eigener Abstand 1 mm')
  ok(!inside(45, 46) && inside(45, 43.5), 'Aussparung im Umriss bleibt frei')
}

console.log(failed ? `\n${failed} Test(s) fehlgeschlagen` : '\nAlle Tests bestanden')
process.exit(failed ? 1 : 0)
