// Altium-Import mit selbst gebauten Dateien: Textfassung („PCB ASCII File") und kleine Binärdateien.  npx tsx tests/altiumText.ts
// Erwartet wird, was die Angaben in Altium bedeuten: Maße in mil, y nach oben, Winkel gegen den Uhrzeigersinn, die erste
// passende Regel nach Rang gilt. (Echte Dateien prüft tests/altium.ts.)
import * as CFB from 'cfb'
import { placeAltiumText } from '../src/core/altium/pcbText'
import { importAltiumPcbDoc, isAltiumPcbDoc } from '../src/core/altium/importPcbDoc'
import { loadProject, saveProject } from '../src/core/edit/project'
import { drillPos, padOutline, pointInPoly, polyArea, rotate } from '../src/core/geom'
import { refillZones } from '../src/core/edit/pour'
import { netRules, pairClearance, rulesOf } from '../src/core/rules'
import { viaOn, type Board, type Footprint, type Pad, type Vec2 } from '../src/core/model'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FAIL '} ${m}`); if (!c) failed++ }
const near = (a: number | undefined, b: number, t = 1e-3) => a !== undefined && Math.abs(a - b) <= t
const at = (p: Vec2 | undefined, x: number, y: number, t = 1e-3) => !!p && near(p.x, x, t) && near(p.y, y, t)
const warned = (b: Board, re: RegExp) => b.warnings.some(w => re.test(w))

// ---------- Baukasten ----------
type V = string | number | boolean
type O = Record<string, V>
const mil = (mm: number) => `${+(mm / 0.0254).toFixed(4)}mil`
const props = (o: O) => Object.entries(o).map(([k, v]) => `|${k}=${typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : v}`).join('')
const rec = (kind: string, o: O) => `|RECORD=${kind}${props(o)}`
/** Umriss als VX/VY-Liste, der erste Punkt am Ende noch einmal wie in Altium */
const loop = (pts: [number, number][], pre = ''): O => Object.fromEntries([...pts, pts[0]].flatMap(([x, y], i) => [[`${pre}KIND${i}`, 0], [`${pre}VX${i}`, mil(x)], [`${pre}VY${i}`, mil(y)]]))
const box = (x0: number, y0: number, x1: number, y1: number): [number, number][] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]
const layer = (id: number, name: string, next: number, h = 0, more: O = {}): O => ({ [`LAYER${id}NAME`]: name, [`LAYER${id}NEXT`]: next, [`LAYER${id}COPTHICK`]: mil(0.035), ...(h ? { [`LAYER${id}DIELTYPE`]: 1, [`LAYER${id}DIELCONST`]: 4.5, [`LAYER${id}DIELHEIGHT`]: mil(h), [`LAYER${id}DIELMATERIAL`]: 'FR-4' } : {}), ...Object.fromEntries(Object.entries(more).map(([k, v]) => [`LAYER${id}${k}`, v])) })
const TWO: O = { ...layer(1, 'Top Layer', 32, 1.53), ...layer(32, 'Bottom Layer', 0) }
/** Oben, Versorgungsebene, eine Signallage innen, unten */
const FOUR: O = { ...layer(1, 'Top Layer', 39, 0.2), ...layer(39, 'Masse', 2, 1.1), ...layer(2, 'Innen', 32, 0.2), ...layer(32, 'Bottom Layer', 0), PLANE1NETNAME: 'GND', PLANE1PULLBACK: mil(0.5) }
const NETS = ['GND', 'VCC', 'SIG']
/** Textdatei mit Platine 0…50 × 0…40 mm (hier: y von −40 bis 0) */
const text = (lines: string[], o: { stack?: O; nets?: string[]; board?: O } = {}) => new TextEncoder().encode([rec('Board', { ...(o.stack ?? TWO), ...loop(box(0, 0, 50, 40)), ...o.board }), ...(o.nets ?? NETS).map((n, i) => rec('Net', { ID: i, NAME: n })), ...lines].join('\r\n'))
const load = (lines: string[], o: Parameters<typeof text>[1] = {}) => importAltiumPcbDoc(text(lines, o), 'Test')
const comp = (id: number, ref: string, x: number, y: number, o: O = {}) => rec('Component', { ID: id, LAYER: 'TOP', X: mil(x), Y: mil(y), ROTATION: 0, PATTERN: 'Teil', SOURCEDESIGNATOR: ref, ...o })
const pad = (o: O & { x: number; y: number; w: number; h: number }) => { const { x, y, w, h, ...r } = o; return rec('Pad', { LAYER: 'TOP', NAME: '1', X: mil(x), Y: mil(y), XSIZE: mil(w), YSIZE: mil(h), SHAPE: 'RECTANGLE', ROTATION: 0, HOLESIZE: '0mil', PLATED: true, PADMODE: 0, NET: 0, ...r }) }
const rule = (kind: string, name: string, prio: number, scope: string, o: O = {}, scope2 = 'All') => rec('Rule', { RULEKIND: kind, NAME: name, PRIORITY: prio, ENABLED: true, SCOPE1EXPRESSION: scope, SCOPE2EXPRESSION: scope2, ...o })
const gap = (name: string, prio: number, scope: string, mm: number, scope2 = 'All', o: O = {}) => rule('Clearance', name, prio, scope, { GAP: mil(mm), GENERICCLEARANCE: mil(mm), ...o }, scope2)
const one = (b: Board, ref: string): Footprint => b.footprints.find(f => f.ref === ref)!
const area = (b: Board, l: string, net: string) => b.zones.filter(z => z.layer === l && b.nets[z.net] === net).reduce((s, z) => s + z.polys.reduce((q, p, i) => q + Math.abs(polyArea(p)) - (z.holes?.[i] ?? []).reduce((h, x) => h + Math.abs(polyArea(x)), 0), 0), 0)
/** Ist an dieser Stelle (Koordinaten wie in Altium, y nach oben) Kupfer einer Fläche? */
const copper = (b: Board, l: string, x: number, y: number) => b.zones.some(z => z.layer === l && z.polys.some((p, i) => pointInPoly(x, -y, p) && !(z.holes?.[i] ?? []).some(h => pointInPoly(x, -y, h))))

console.log('Abgeschnittene Textdatei')
{
  const line = (x: number) => rec('Track', { LAYER: 'TOP', NET: 1, X1: mil(x), Y1: mil(5), X2: mil(x + 5), Y2: mil(5), WIDTH: mil(0.25) }), t = new TextDecoder().decode(text([line(5), line(15), line(25)]))
  const b = (s: string) => importAltiumPcbDoc(new TextEncoder().encode(s), 'Test'), RE = /^Die Datei ist abgeschnitten/, at0 = t.lastIndexOf('|RECORD=')
  ok(!warned(b(t), RE) && !warned(b(t + '\r\n'), RE) && !warned(b(t.slice(0, at0)), RE), 'vollständig, mit und ohne letztes Zeilenende: kein Hinweis')
  let silent = 0, odd = 0
  for (let n = at0 + 1; n < t.length; n++) { const c = b(t.slice(0, n)); if (!warned(c, RE)) silent++; if (c.tracks.length !== 2) odd++ }
  ok(!silent && !odd, `mitten in der letzten Zeile an jeder Stelle: ${silent}× ohne Hinweis, ${odd}× mit halber Bahn`)
}

console.log('Platine und Lagen')
{
  ok(isAltiumPcbDoc(text([])) && !isAltiumPcbDoc(new TextEncoder().encode('(kicad_pcb (version 1))')), 'Textfassung wird erkannt')
  const b = load([rec('Region', { LAYER: 'MULTILAYER', NET: -1, KIND: 0, ISBOARDCUTOUT: true, ...loop(box(20, 10, 25, 15)) })])
  ok(at(b.outline[0][0], 0, 0) && at(b.outline[0][2], 50, -40) && b.outline.length === 2 && near(Math.abs(polyArea(b.outline[1])), 25), 'Umriss in mm mit y nach unten, Ausschnitt')
  ok(near(b.thickness, 1.6) && b.copperLayers.join() === 'F.Cu,B.Cu' && near(b.copperThickness['F.Cu'], 0.035, 1e-4), `Dicke ${b.thickness} mm, zwei Lagen`)
  // dünne Platine: 0,33 mm Kern sind 0,4 mm, nicht 1,6
  const thin = load([], { stack: { ...layer(1, 'Top Layer', 32, 0.33), ...layer(32, 'Bottom Layer', 0) } })
  ok(near(thin.thickness, 0.4) && !warned(thin, /Lagenaufbau/), `dünne Platine bleibt dünn (${thin.thickness} mm)`)
  const four = load([], { stack: FOUR })
  ok(four.copperLayers.join() === 'F.Cu,In1.Cu,In2.Cu,B.Cu' && four.stackup !== undefined && near(four.thickness, 1.6), 'Versorgungsebene liegt in der Kette zwischen den Signallagen')
  const none = load([], { stack: { LAYER1NAME: 'Top Layer', LAYER1NEXT: 32, LAYER32NAME: 'Bottom Layer' } })
  ok(none.thickness === 1.6 && warned(none, /keine Dicke/), 'ohne Angabe: 1,6 mm mit Hinweis')
  const bow = load([], { board: { KIND1: 1, CX1: mil(50), CY1: mil(20), R1: mil(20), SA1: 270, EA1: 90, VX1: mil(50), VY1: mil(0), VX2: mil(50), VY2: mil(40) } })
  ok(near(Math.max(...bow.outline[0].map(p => p.x)), 70, 0.01) && near(Math.abs(polyArea(bow.outline[0])), 2000 + Math.PI * 200, 2), 'Bogen im Umriss')
}

console.log('Umriss: Kerben und lose Linien')
{
  const cut = (x0: number, y0: number, x1: number, y1: number) => rec('Region', { LAYER: 'MULTILAYER', NET: -1, KIND: 0, ISBOARDCUTOUT: true, ...loop(box(x0, y0, x1, y1)) })
  const b = load([cut(-5, 10, 5, 15), cut(20, 10, 25, 15), cut(23, 10, 30, 15)])
  ok(b.outline.length === 2 && near(Math.abs(polyArea(b.outline[0])), 2000 - 25, 0.01) && near(Math.abs(polyArea(b.outline[1])), 50, 0.01), `Ausschnitt über den Rand ist eine Kerbe, zwei überlappende sind eine Öffnung (${b.outline.map(l => Math.abs(polyArea(l)).toFixed(1)).join(', ')} mm²)`)
  // Board-Form viel zu groß, der wahre Umriss steht auf Mechanical 1; ein Strich darin (Schlitz?), einer daneben (Zeichnung)
  const line = (x1: number, y1: number, x2: number, y2: number) => rec('Track', { LAYER: 'MECHANICAL1', X1: mil(x1), Y1: mil(y1), X2: mil(x2), Y2: mil(y2), WIDTH: mil(0.1) })
  const frame = [line(0, 0, 50, 0), line(50, 0, 50, 40), line(50, 40, 0, 40), line(0, 40, 0, 0), pad({ x: 20, y: 20, w: 1, h: 1 })], big = { board: loop(box(-80, -80, 130, 120)) }
  const m = load([...frame, line(10, 30, 20, 30), line(60, 0, 70, 0)], big), clean = load([...frame, line(60, 0, 70, 0)], big)
  ok(near(Math.abs(polyArea(m.outline[0])), 2000, 0.01) && warned(m, /^1 offene Linie/) && !warned(clean, /offene Linie/), 'Umriss von der Mechanik-Lage: loser Strich in der Platine wird gemeldet, einer daneben nicht')
  // Drehwinkel ohne Langloch-Art kommt vor (Rest aus der Bibliothek): Das Loch ist laut Datei rund
  const h = (o: O) => { const p = one(load([comp(0, 'J1', 20, 20), pad({ COMPONENT: 0, x: 20, y: 20, w: 1.05, h: 1.46, LAYER: 'MULTILAYER', HOLESIZE: mil(0.6), ...o })]), 'J1').pads[0].drill!; return `${p.d.toFixed(2)}×${(p.w ?? p.d).toFixed(2)}` }
  ok(h({ HOLETYPE: 0, HOLEWIDTH: mil(0.6), HOLEROTATION: 270 }) === '0.60×0.60' && h({ HOLETYPE: 2, HOLEWIDTH: mil(1.2), HOLEROTATION: 90 }) === '0.60×1.20', 'rundes Loch mit Drehwinkel bleibt rund, Langloch behält Länge und Richtung')
}

console.log('Bahnen, Bögen, Füllungen')
{
  const b = load([
    rec('Track', { LAYER: 'TOP', NET: 2, X1: mil(1), Y1: mil(2), X2: mil(5), Y2: mil(2), WIDTH: mil(0.3) }), rec('Arc', { LAYER: 'BOTTOM', NET: 1, 'LOCATION.X': mil(10), 'LOCATION.Y': mil(10), RADIUS: mil(5), STARTANGLE: 0, ENDANGLE: 90, WIDTH: mil(0.2) }),
    rec('Arc', { LAYER: 'TOPOVERLAY', 'LOCATION.X': mil(30), 'LOCATION.Y': mil(10), RADIUS: mil(2), STARTANGLE: 0, ENDANGLE: 360, WIDTH: mil(0.15) }), rec('Fill', { LAYER: 'TOP', NET: 0, X1: mil(20), Y1: mil(20), X2: mil(24), Y2: mil(22), ROTATION: 90 }),
    rec('Track', { LAYER: 'MECHANICAL13', X1: mil(1), Y1: mil(1), X2: mil(2), Y2: mil(1), WIDTH: mil(0.1) }), rec('Track', { LAYER: 'MID5', X1: mil(1), Y1: mil(1), X2: mil(2), Y2: mil(1), WIDTH: mil(0.1) })
  ]), t = b.tracks[0], a = b.tracks[1]
  ok(at(t.a, 1, -2) && at(t.b, 5, -2) && near(t.w, 0.3) && b.nets[t.net] === 'SIG' && t.layer === 'F.Cu', 'Bahn')
  ok(at(a.a, 15, -10) && at(a.b, 10, -15) && at(a.m, 10 + 5 / Math.SQRT2, -10 - 5 / Math.SQRT2) && a.layer === 'B.Cu', 'Bogen gegen den Uhrzeigersinn, y nach oben')
  ok(b.graphics.some(g => g.layer === 'F.SilkS' && g.shape.t === 'circle' && near(g.shape.r, 2)), 'Vollkreis im Druck')
  const z = b.zones.find(z => z.layer === 'F.Cu')!, xs = z.polys[0].map(p => p.x), ys = z.polys[0].map(p => p.y)
  ok(b.nets[z.net] === 'GND' && near(Math.max(...xs) - Math.min(...xs), 2) && near(Math.max(...ys) - Math.min(...ys), 4), 'Füllung um 90° gedreht')
  ok(b.graphics.some(g => g.layer === 'Mech13') && b.tracks.length === 2, 'Mechanik-Lage bleibt Zeichnung, Lage außerhalb des Aufbaus entfällt')
}

console.log('Vias')
{
  const via = (x: number, o: O = {}) => rec('Via', { NET: 0, X: mil(x), Y: mil(5), DIAMETER: mil(0.6), HOLESIZE: mil(0.3), STARTLAYER: 'TOP', ENDLAYER: 'BOTTOM', ...o })
  const b = load([via(5), via(6, { ENDLAYER: 'MID1' }), via(7, { STARTLAYER: 'MID1' }), via(8, { TENTINGTOP: true }), via(9, { SOLDERMASKEXPANSIONMODE: 'Manual', SOLDERMASKEXPANSION_MANUAL: mil(0.1) }), via(10, { SOLDERMASKEXPANSIONMODE: 'Manual', SOLDERMASKEXPANSION_MANUAL: '-1000mil' }), via(11, { ENDLAYER: 'PLANE1' }),
    via(12, { PADMODE: 1, TOPLAYERSIZE: mil(0.9), MIDLAYER1SIZE: mil(0.3), BOTTOMLAYERSIZE: mil(0.7) }), via(13, { ENDLAYER: 'MID9' }), via(14, { DIAMETER: mil(0.3) })], { stack: FOUR }), v = (x: number) => b.vias.find(v => near(v.at.x, x))!
  ok(v(5).span === undefined && near(v(5).d, 0.6) && near(v(5).drill, 0.3), 'durchgehend')
  ok(v(6).span?.join() === 'F.Cu,In2.Cu' && v(7).span?.join() === 'In2.Cu,B.Cu' && v(11).span?.join() === 'F.Cu,In1.Cu', `Sackloch: ${v(6).span}, ${v(7).span}, bis zur Ebene ${v(11).span}`)
  ok(!viaOn(v(6), 'B.Cu', b) && viaOn(v(6), 'In2.Cu', b), 'Sackloch hat unten kein Kupfer')
  ok(v(5).tentTop === false && v(8).tentTop === true && v(8).tentBottom === false && v(9).tentTop === false && v(10).tentTop === true && v(10).tentBottom === true, 'Lötstopp: ohne Angabe offen, abgedeckt je Seite, stark negative Aufweitung deckt ab')
  ok(near(v(12).d, 0.7) && !!v(12).bare?.includes('In2.Cu') && warned(b, /je Lage einen anderen Durchmesser/), `Durchmesser je Lage: kleinster Ring ${v(12).d} mm, ohne Ring auf ${v(12).bare}`)
  ok(warned(b, /Lagenspanne nicht lesbar/) && v(13).span === undefined, 'unlesbare Spanne: durchgehend, mit Hinweis')
  ok(near(v(14).d, v(14).drill), 'Via ohne Restring bleibt erhalten')
}

console.log('Pads')
{
  const F = (o: O & { x: number; y: number; w: number; h: number }) => pad({ COMPONENT: 0, ...o }), T = { LAYER: 'MULTILAYER', HOLESIZE: mil(1) }
  const b = load([
    comp(0, 'U1', 20, 20, { ROTATION: 30 }),
    F({ NAME: 'A', x: 20, y: 20, w: 2, h: 1, ROTATION: 30, NET: 2 }), F({ NAME: 'B', x: 25, y: 20, w: 2, h: 1, SHAPE: 'ROUND', LAYER: 'BOTTOM' }), F({ NAME: 'C', x: 30, y: 20, w: 2, h: 2, SHAPE: 'OCTAGONAL' }),
    F({ NAME: 'D', x: 35, y: 20, w: 2, h: 1, SHAPE: 'ROUNDEDRECTANGLE', TOPLAYERCRPCT: 50 }), F({ NAME: 'E', x: 40, y: 20, w: 2, h: 1, SHAPE: 'ROUNDEDRECTANGLE', TOPLAYERCRPCT: 0 }),
    F({ NAME: 'G', x: 20, y: 25, w: 3, h: 2, SHAPE: 'ROUND', ...T }), F({ NAME: 'H', x: 25, y: 25, w: 2, h: 2, SHAPE: 'ROUND', ...T, LAYER: 'TOP' }), F({ NAME: 'I', x: 30, y: 25, w: 3, h: 3, ...T, PADXOFFSET0: mil(0.5), PADYOFFSET0: mil(0.25), ROTATION: 90 }),
    F({ NAME: 'J', x: 35, y: 25, w: 1.6, h: 1.6, SHAPE: 'ROUND', ...T, PADMODE: 1, TOPXSIZE: mil(1.6), TOPYSIZE: mil(1.6), TOPSHAPE: 'ROUND', MIDXSIZE: mil(1.4), MIDYSIZE: mil(1.4), MIDSHAPE: 'ROUND', BOTXSIZE: mil(2.4), BOTYSIZE: mil(2.4), BOTSHAPE: 'RECTANGLE' }),
    // Bohrung 1 × 2 mm, im Pad-System hochkant (90°): Das Pad ist 1,6 breit und 2,6 hoch, beides mit dem Pad um 90° gedreht
    F({ NAME: 'K', x: 40, y: 25, w: 1.6, h: 2.6, SHAPE: 'ROUND', ...T, HOLETYPE: 2, HOLEWIDTH: mil(2), HOLEROTATION: 90, ROTATION: 90 }), F({ NAME: 'L', x: 45, y: 25, w: 4, h: 4, ...T, HOLETYPE: 2, HOLEWIDTH: mil(2), HOLEROTATION: 45 }),
    F({ NAME: '', x: 20, y: 30, w: 3, h: 3, SHAPE: 'ROUND', ...T, HOLESIZE: mil(3), PLATED: false, NET: -1 }), F({ NAME: 'N', x: 25, y: 30, w: 3, h: 3, SHAPE: 'ROUND', ...T, PLATED: false, NET: -1 }), F({ NAME: '', x: 30, y: 30, w: 1, h: 1, SHAPE: 'ROUND', ...T, PLATED: true, NET: -1 }),
    F({ NAME: 'P', x: 35, y: 30, w: 2, h: 2, TENTINGTOP: true, SOLDERMASKEXPANSIONMODE: 'Manual', SOLDERMASKEXPANSION_MANUAL: mil(0.1) }), F({ NAME: 'Q', x: 40, y: 30, w: 2, h: 2, PASTEMASKEXPANSIONMODE: 'Manual', PASTEMASKEXPANSION_MANUAL: '-3937mil' }), F({ NAME: 'R', x: 45, y: 30, w: 2, h: 2, SHAPE: 'STAR', PASTEMASKEXPANSIONMODE: 'Manual', PASTEMASKEXPANSION_MANUAL: mil(-0.05) }),
    F({ NAME: 'S', x: 10, y: 30, w: 2, h: 2, LAYER: 'MULTILAYER' }), F({ NAME: 'X', x: 10, y: 20, w: 1, h: 1, SHAPE: 'ROUND', LAYER: 'MECHANICAL13', NET: -1 }), F({ NAME: 'Y', x: 10, y: 25, w: 1, h: 1, LAYER: 'TOPPASTE', NET: -1 }),
    pad({ NAME: 'TP7', x: 5, y: 5, w: 2, h: 2, SHAPE: 'ROUND', NET: 1 })
  ]), f = one(b, 'U1'), all = (n: string) => f.pads.filter(p => p.num === n), p = (n: string) => all(n)[0]
  // Ecke (1 | 0,5) des Pads um 30° gegen den Uhrzeigersinn gedreht
  const c30 = Math.cos(Math.PI / 6), s30 = 0.5
  ok(padOutline(p('A')).some(q => at(q, 20 + c30 * 1 - s30 * 0.5, -(20 + s30 * 1 + c30 * 0.5))) && b.nets[p('A').net] === 'SIG' && p('A').layers.join() === 'F.Cu,F.Mask,F.Paste', 'gedrehtes Pad liegt richtig, mit Lack und Paste')
  ok(f.pads.every(q => { const r = rotate(q.local, f.rot); return at(q.at, f.at.x + r.x, f.at.y + r.y) }), 'Lage im Bauteil passt zu Lage und Winkel des Bauteils')
  ok(p('B').shape === 'oval' && p('B').layers.join() === 'B.Cu,B.Mask,B.Paste' && !!p('C').poly && padOutline(p('C')).length === 8 && near(p('D').rratio, 0.25) && p('D').shape === 'roundrect' && near(p('E').rratio, 0), 'oval, achteckig, abgerundet mit 50 % und 0 %')
  ok(p('G').type === 'thru' && near(p('G').drill?.d, 1) && p('G').layers.join() === 'F.Cu,B.Cu,F.Mask,B.Mask', 'Durchsteckpad ohne Paste')
  ok(p('H').layers.join() === 'F.Cu,F.Mask' && !!p('H').bare?.includes('B.Cu'), 'Pad mit Bohrung nur auf der Oberseite hat unten kein Kupfer')
  // Versatz (0,5 | 0,25) im Pad-System, um 90° gedreht: (−0,25 | 0,5); die Bohrung bleibt am Bezugspunkt
  ok(at(p('I').at, 29.75, -25.5) && at(drillPos(p('I')), 30, -25), `Pad gegen seine Bohrung versetzt (${p('I').at.x.toFixed(2)} | ${p('I').at.y.toFixed(2)})`)
  ok(all('J').length === 2 && near(p('J').size.x, 1.6) && all('J')[1].layers.join() === 'B.Cu,B.Mask' && near(all('J')[1].size.x, 2.4) && all('J')[1].type === 'connect', 'Form je Lage: gemeinsamer Kern, unten ein größeres Kupferstück ohne Lotpaste')
  const slot = (q: Pad) => { const o = padOutline(q), c = drillPos(q), d = q.drill!, w = d.w ?? d.d, long = Math.max(d.d, w), a = d.d >= w ? 0 : 90; return [-1, 1].every(s => { const v = rotate({ x: s * (long / 2 - 0.01), y: 0 }, q.rot + a); return pointInPoly(c.x + v.x, c.y + v.y, o) }) }
  ok(near(p('K').drill?.d, 1) && near(p('K').drill?.w, 2) && slot(p('K')), 'Langloch: der Winkel zählt vom Pad aus, das Loch liegt längs im gedrehten Pad')
  ok(!!p('L').poly && near(p('L').drill?.d, 2) && near(p('L').drill?.w, 1) && slot(p('L')) && near(Math.abs(polyArea(padOutline(p('L')))), 16, 0.02), 'Langloch schräg im Pad: Bohrung und Umriss stimmen')
  const free = f.pads.filter(q => q.type === 'np_thru')
  ok(free.length === 3 && free.every(q => q.net === 0) && near(free[0].drill?.d, 3), 'Löcher ohne Hülse, auch das ohne Kupfer und Netz trotz Haken „plated"')
  ok(all('N').length === 2 && all('N').some(q => q.type === 'connect' && q.layers.includes('F.Cu') && q.layers.includes('B.Cu') && near(q.size.x, 3)), 'Kupferring um ein Loch ohne Hülse bleibt als Kupfer erhalten')
  ok(!p('P').layers.includes('F.Mask') && near(p('P').maskGrow, 0.1) && !p('Q').layers.includes('F.Paste') && near(p('R').pasteMargin, -0.05), 'Lötstopp abgedeckt, eigene Aufweitung, Paste abgeschaltet und verkleinert')
  ok(p('R').shape === 'circle' && warned(b, /1 Pad\(s\) haben eine Form, die BoardLab nicht kennt/), 'unbekannte Form wird genannt')
  ok(p('S').type === 'connect' && !p('S').layers.some(l => l.endsWith('.Paste')) && p('S').layers.includes('B.Cu'), 'Pad ohne Bohrung auf allen Lagen ist kein SMD-Pad')
  ok(!p('X') && f.graphics.some(g => g.layer === 'Mech13' && g.shape.t === 'poly') && p('Y').layers.join() === 'F.Paste' && p('Y').type === 'smd', 'Markierung auf einer Mechanik-Lage ist Zeichnung, Pad nur in Lotpaste bleibt Pad')
  ok(one(b, 'TP7')?.pads.length === 1 && one(b, 'TP7').excludeFromBom, 'einzelnes Pad ohne Bauteil')
}

console.log('Bauteile und Texte')
{
  const T = (o: O) => rec('Text', { LAYER: 'TOPOVERLAY', HEIGHT: mil(1), WIDTH: mil(0.15), ROTATION: 0, ...o })
  const b = load([
    comp(3, 'R1', 10, 10, { ROTATION: 90, LAYER: 'BOTTOM', PATTERN: 'R0603', SOURCEDESCRIPTION: 'Widerstand', SOURCELIBREFERENCE: 'RES', NAMEON: true, COMMENTON: true, HEIGHT: mil(0.5) }), comp(4, 'NT1', 20, 10, { COMPONENTKIND: 4 }), comp(5, 'M1', 25, 10, { COMPONENTKIND: 5 }), comp(6, 'C1', 30, 10, { NAMEON: false }),
    pad({ COMPONENT: 3, NAME: '1', x: 10, y: 11, w: 0.8, h: 0.8, LAYER: 'BOTTOM' }), pad({ COMPONENT: 4, NAME: '1', x: 20, y: 10, w: 1, h: 1 }), pad({ COMPONENT: 4, NAME: '2', x: 21, y: 10, w: 1, h: 1, NET: 1 }), pad({ COMPONENT: 5, x: 25, y: 10, w: 1, h: 1 }), pad({ COMPONENT: 6, x: 30, y: 10, w: 1, h: 1 }),
    rec('Track', { COMPONENT: 4, LAYER: 'TOP', X1: mil(20), Y1: mil(10), X2: mil(21), Y2: mil(10), WIDTH: mil(0.5) }),
    T({ COMPONENT: 3, LAYER: 'BOTTOMOVERLAY', DESIGNATOR: true, TEXT: 'R1', X: mil(12), Y: mil(8), ROTATION: 90, MIRROR: true }), T({ COMPONENT: 3, LAYER: 'BOTTOMOVERLAY', COMMENT: true, TEXT: '10k', X: mil(13), Y: mil(8), MIRROR: true }), T({ COMPONENT: 6, DESIGNATOR: true, TEXT: 'C1', X: mil(30), Y: mil(12) }), T({ COMPONENT: 6, COMMENT: true, TEXT: '100n', X: mil(30), Y: mil(13) }), T({ COMPONENT: 3, LAYER: 'BOTTOMOVERLAY', TEXT: '.Designator', X: mil(12), Y: mil(12), MIRROR: true }),
    T({ TEXT: 'Größe', WIDESTRING: '71,114,246,223,101', X: mil(5), Y: mil(35) }), T({ TEXT: 'ARIAL', X: mil(5), Y: mil(30), HEIGHT: mil(2), USETTFONTS: true, FONTNAME: 'Arial' }), T({ TEXT: 'NEG', X: mil(5), Y: mil(25), INVERTED: true, INVERTEDTTTEXTBORDER: mil(0.2) }), T({ TEXT: 'Notiz', LAYER: 'MECHANICAL1', X: mil(5), Y: mil(20) })
  ]), r = one(b, 'R1'), nt = one(b, 'NT1')
  ok(r.side === 'bottom' && r.rot === 90 && at(r.at, 10, -10) && r.lib === 'R0603' && r.value === '10k' && near(r.height, 0.5) && r.props.Description === 'Widerstand', 'Bauteil auf der Unterseite mit Wert, Bauform und Höhe')
  ok(at(r.pads[0].at, 10, -11) && at(r.pads[0].local, 1, 0) && r.pads[0].layers.join() === 'B.Cu,B.Mask,B.Paste', `Pad im Bauteil auf der Unterseite (${r.pads[0].local.x.toFixed(2)} | ${r.pads[0].local.y.toFixed(2)})`)
  const t = r.texts.find(t => t.text === 'R1')!
  ok(t.mirror && t.rot === 90 && t.layer === 'B.SilkS' && at(t.at, 12, -8) && t.justify === 'left' && t.vAlign === 'bottom' && near(t.size, 1) && near(t.thickness, 0.15), 'Bezeichner auf der Unterseite gespiegelt, Bezugspunkt links unten')
  ok(r.texts.length === 3 && r.texts.filter(t => t.text === 'R1').length === 2, 'sichtbarer Wert steht im Druck, „.Designator" wird eingesetzt')
  ok(one(b, 'C1').texts.length === 0 && one(b, 'C1').value === '100n', 'ausgeblendete Texte fehlen im Druck, der Wert zählt trotzdem')
  ok(nt.netTie === true && nt.excludeFromBom && nt.excludeFromPos && nt.graphics.some(g => g.layer === 'F.Cu') && !b.tracks.length, 'Netzbrücke: ihr Kupfer gehört zum Bauteil und ist keine Bahn')
  ok(one(b, 'M1').excludeFromBom && !one(b, 'M1').netTie, 'Bauteilart „ohne Stückliste"')
  ok(b.texts.some(t => t.text === 'Größe'), 'Umlaute aus der Liste der Zeichennummern')
  const a = b.texts.find(t => t.text === 'ARIAL')!
  // TrueType: 2 mm sind die Zeilenhöhe (1,117 Geviert), Großbuchstaben sind 0,716 Geviert hoch
  ok(near(a.size, 2 / 1.117 * 0.716, 0.01), `TrueType: aus 2 mm Zeilenhöhe werden ${a.size.toFixed(2)} mm Großbuchstaben`)
  ok(!b.texts.some(t => t.text === 'NEG') && b.graphics.some(g => g.layer === 'F.SilkS' && g.shape.t === 'poly' && g.shape.fill), 'Negativschrift wird eine Fläche mit freien Buchstaben')
  ok(!b.texts.some(t => t.text === 'Notiz'), 'Notizen auf Mechanik-Lagen kommen nicht in den Druck')
}

console.log('3D-Körper')
{
  const body = (o: O, pts = box(18, 19, 22, 21)) => rec('ComponentBody', { COMPONENT: 0, LAYER: 'MECHANICAL13', ...loop(pts), 'MODEL.MODELTYPE': 0, ...o })
  const b = load([comp(0, 'U1', 20, 20, { ROTATION: 90, LOCKED: 'TRUE' }), comp(1, 'U2', 40, 20, { LAYER: 'BOTTOM', LOCKED: 'FALSE', PRIMITIVELOCK: 'TRUE' }), pad({ COMPONENT: 0, x: 20, y: 20, w: 1, h: 1 }), pad({ COMPONENT: 1, x: 40, y: 20, w: 1, h: 1, LAYER: 'BOTTOM' }),
    body({ STANDOFFHEIGHT: mil(0.2), OVERALLHEIGHT: mil(1.5), BODYCOLOR3D: 255, BODYOPACITY3D: 0.5, BODYPROJECTION: 0 }), body({ 'MODEL.MODELTYPE': 2, 'MODEL.CYLINDER.RADIUS': mil(1), 'MODEL.CYLINDER.HEIGHT': mil(3), 'MODEL.2D.X': mil(20), 'MODEL.2D.Y': mil(22), 'MODEL.3D.DZ': mil(0.5), OVERALLHEIGHT: mil(3.5) }), body({ STANDOFFHEIGHT: '0mil', OVERALLHEIGHT: mil(2), BODYPROJECTION: 1 }),
    rec('ComponentBody', { COMPONENT: 1, LAYER: 'MECHANICAL13', ...loop(box(38, 19, 42, 21)), 'MODEL.MODELTYPE': 0, STANDOFFHEIGHT: '0mil', OVERALLHEIGHT: mil(1), BODYPROJECTION: 1 })])
  const s = one(b, 'U1').solids!, w = (q: { pts: Vec2[] }) => [Math.max(...q.pts.map(p => p.x)) - Math.min(...q.pts.map(p => p.x)), Math.max(...q.pts.map(p => p.y)) - Math.min(...q.pts.map(p => p.y))]
  ok(b.footprints.map(f => !!f.locked).join() === 'true,false', 'gesperrtes Bauteil bleibt festgesetzt; gesperrte Einzelteile im Bauteil (die Vorgabe) zählen nicht')
  ok(s.length === 3 && near(s[0].z0, 0.2) && near(s[0].z1, 1.5) && s[0].color === '#ff0000' && s[0].opacity === 0.5, 'Körper mit Bodenabstand, Höhe, Farbe und Durchsicht')
  ok(near(w(s[0])[0], 2) && near(w(s[0])[1], 4), 'Umriss im System des gedrehten Bauteils')
  ok(near(s[1].z0, 0.5) && near(s[1].z1, 3.5) && near(w(s[1])[0], 2, 0.02) && near(one(b, 'U1').height, 3.5), 'Zylinder, größte Höhe zählt')
  ok(near(s[2].z1, -1.6) && near(s[2].z0, -3.6), `Körper auf der Gegenseite liegt unter der Platine (${s[2].z0} … ${s[2].z1})`)
  ok(near(one(b, 'U2').solids![0].z1, 1) && near(one(b, 'U2').solids![0].z0, 0), 'bestücktes Teil unten: Höhe zählt von seiner Seite aus')
}

console.log('Kupferflächen')
{
  const poly = (id: number, o: O, pts: [number, number][]) => rec('Polygon', { ID: id, POLYGONTYPE: 'Polygon', HATCHSTYLE: 'Solid', LAYER: 'TOP', ...loop(pts), ...o })
  const lines = [
    // Rang: Polygon 0 wird nach 1 gegossen; die Kennungen stehen nicht in der Reihenfolge der Datei
    poly(7, { NET: 1, NAME: 'VCC-Insel', POURINDEX: 1, REMOVEDEAD: true, REMOVENECKS: true, NECKWIDTHTHRESHOLD: mil(0.2) }, box(5, 5, 15, 15)), poly(4, { NET: 0, NAME: 'Masse', POURINDEX: 2, REMOVEDEAD: false, REMOVENECKS: false }, box(2, 2, 40, 30)), poly(9, { NET: 0, HATCHSTYLE: '45Degree' }, box(2, 2, 4, 4)), poly(8, { NET: 0, KEEPOUT: true }, box(2, 2, 4, 4)),
    rec('Region', { LAYER: 'TOP', NET: -1, POLYGON: 7, KIND: 0, ...loop(box(5, 5, 15, 15)) }), rec('Region', { LAYER: 'TOP', NET: 0, KIND: 0, HOLECOUNT: 1, ...loop(box(2, 2, 40, 30)), ...loop(box(4.5, 4.5, 15.5, 15.5), 'HOLE0') }),
    rec('Region', { LAYER: 'TOP', NET: -1, KIND: 1, ...loop(box(30, 5, 35, 10)) }), rec('Region', { LAYER: 'BOTTOM', NET: 1, KIND: 0, HOLECOUNT: 1, ...loop(box(30, 30, 35, 35)) }),
    rec('Rule', { RULEKIND: 'Clearance', NAME: 'Grund', PRIORITY: 2, ENABLED: true, SCOPE1EXPRESSION: 'All', SCOPE2EXPRESSION: 'All', GENERICCLEARANCE: mil(0.25) }), gap('Netz', 1, "InNet('SIG')", 0.9), rule('PolygonConnect', 'Erde', 1, "InNet('GND')", { CONNECTSTYLE: 'Direct' }, "HasFootprint('M3')"),
    rule('PolygonConnect', 'Sonst', 2, 'All', { 'THPAD.CONNECTSTYLE': 'Relief', 'THPAD.AIRGAPWIDTH': mil(0.3), 'THPAD.RELIEFCONDUCTORWIDTH': mil(0.4), 'SMDPAD.CONNECTSTYLE': 'Direct' }), rule('BoardOutlineClearance', 'Rand', 1, 'All', { GENERICCLEARANCE: mil(0.6) }),
    comp(0, 'H1', 20, 20, { PATTERN: 'M3' }), pad({ COMPONENT: 0, x: 20, y: 20, w: 6, h: 6, SHAPE: 'ROUND', LAYER: 'MULTILAYER', HOLESIZE: mil(3.2) }), comp(1, 'X1', 25, 20), pad({ COMPONENT: 1, x: 25, y: 20, w: 2, h: 2, SHAPE: 'ROUND', LAYER: 'MULTILAYER', HOLESIZE: mil(1) }), pad({ COMPONENT: 1, NAME: '2', x: 28, y: 20, w: 2, h: 2 })
  ], b = load(lines), pv = b.pours!.find(p => b.nets[p.net] === 'VCC')!, pg = b.pours!.find(p => b.nets[p.net] === 'GND')!
  ok(b.pours!.length === 2 && pv.priority > pg.priority && pv.removeIslands && !pg.removeIslands && near(pv.minWidth, 0.2), 'zwei Flächen mit Rang, Inseln und Mindestbreite; gerasterte und Sperr-Polygone sind keine')
  ok(near(area(b, 'F.Cu', 'VCC'), 100, 0.01) && b.zones.some(z => b.nets[z.net] === 'VCC' && z.pour === b.pours!.indexOf(pv)), 'Füllung ohne eigenes Netz gehört über die Kennung zu ihrem Polygon')
  ok(near(area(b, 'F.Cu', 'GND'), 38 * 28 - 121, 0.01) && !copper(b, 'F.Cu', 10, 4.6) && copper(b, 'F.Cu', 20, 4), 'Füllung mit Aussparung')
  ok(b.pourCutouts?.length === 1 && b.pourCutouts[0].bans === undefined && at(b.pourCutouts[0].poly[0], 30, -5), 'Ausschnitt für Flächen verbietet nur Flächen')
  ok(warned(b, /1 Aussparung\(en\).*nicht lesbar/), 'Aussparung ohne Umriss wird genannt')
  ok(near(pg.clearance, 0.25) && near(pg.netClearance?.[3], 0.9) && near(pg.edgeClearance, 0.6), 'Abstände der Fläche: allgemein, zu einem einzelnen Netz, zum Rand')
  ok(pg.connect === 'relief' && pg.connectSmd === 'solid' && near(pg.thermalGap, 0.3) && near(pg.spokeWidth, 0.4), 'Anschluss: durchgesteckt mit Wärmefalle, SMD voll')
  ok(one(b, 'H1').pads[0].join?.how === 'solid' && one(b, 'X1').pads.every(p => !p.join), 'eine Regel für eine Bauform gilt nur für deren Pads')
  // ungefüllt: BoardLab füllt nach den Regeln und hält den Abstand
  const e = load([...lines.filter(l => !/RECORD=Region/.test(l)), rec('Track', { LAYER: 'TOP', NET: 2, X1: mil(30), Y1: mil(25), X2: mil(36), Y2: mil(25), WIDTH: mil(0.3) })])
  // Laut Datei käme die Masse zuerst, gefüllt ist die Insel: Neu gefüllt darf die Masse sie nicht verdrängen
  const swap = lines.map(l => l.replace(/POURINDEX=1(?=\D|$)/, 'POURINDEX=3').replace(/REMOVEDEAD=\w+/, 'REMOVEDEAD=FALSE')), w = load(swap), wv = w.pours!.find(p => w.nets[p.net] === 'VCC')!, wg = w.pours!.find(p => w.nets[p.net] === 'GND')!, again = refillZones(w).board
  ok(swap.some((l, i) => l !== lines[i]) && wv.priority > wg.priority && copper(again, 'F.Cu', 10, 10) && again.zones.filter(z => again.nets[z.net] === 'VCC' && z.layer === 'F.Cu').length > 0 && Math.abs(area(again, 'F.Cu', 'VCC') - 100) < 2, `Rang folgt der Füllung, nicht der Angabe in der Datei (Insel neu gefüllt: ${area(again, 'F.Cu', 'VCC').toFixed(1)} mm²)`)
  ok(warned(e, /stehen ohne Füllung/) && copper(e, 'F.Cu', 33, 27) && !copper(e, 'F.Cu', 33, 25.9) && !copper(e, 'F.Cu', 33, 25), 'Fläche ohne Füllung: nach den Regeln gefüllt, 0,9 mm Abstand zum Netz SIG')
}

console.log('Versorgungsebenen')
{
  const T = (x: number, net: number, comp = 0) => pad({ COMPONENT: comp, NAME: String(x), x, y: 20, w: 2, h: 2, SHAPE: 'ROUND', LAYER: 'MULTILAYER', HOLESIZE: mil(1), NET: net })
  const base = [comp(0, 'X1', 20, 20), T(20, 0), T(25, 1), rec('Via', { NET: 2, X: mil(30), Y: mil(20), DIAMETER: mil(0.6), HOLESIZE: mil(0.3), STARTLAYER: 'TOP', ENDLAYER: 'BOTTOM' }), rule('PlaneClearance', 'Ebene', 1, 'All', { CLEARANCE: mil(0.4) }), rule('PlaneConnect', 'Ebene', 1, 'All', { PLANECONNECTSTYLE: 'Relief', RELIEFAIRGAP: mil(0.3), RELIEFCONDUCTORWIDTH: mil(0.5) })]
  const b = load(base, { stack: FOUR }), p = b.pours!.find(p => p.layer === 'In1.Cu')!
  ok(b.nets[p.net] === 'GND' && near(p.edgeClearance, 0.5) && near(p.clearance, 0.4) && p.connect === 'relief' && near(p.thermalGap, 0.3), 'Ebene mit Netz, Randabstand und Freistellung')
  ok(copper(b, 'In1.Cu', 5, 5) && !copper(b, 'In1.Cu', 0.3, 20) && copper(b, 'In1.Cu', 0.7, 20), 'gefüllt bis 0,5 mm vor die Kante')
  // Bohrung 1 mm + 0,4 mm: frei bis 0,9 mm um die Mitte, danach Kupfer
  ok(!copper(b, 'In1.Cu', 25.85, 20) && copper(b, 'In1.Cu', 25.95, 20) && !copper(b, 'In1.Cu', 30.5, 20) && copper(b, 'In1.Cu', 30.6, 20), 'fremde Pads und Vias: Freistellung ab der Bohrung')
  ok(!!one(b, 'X1').pads.find(q => q.num === '25')!.bare?.includes('In1.Cu') && !!b.vias[0].bare?.includes('In1.Cu') && one(b, 'X1').pads.find(q => q.num === '20')!.layers.includes('In1.Cu'), 'ohne Anschluss kein Restring auf der Ebene, mit Anschluss schon')
  // Regel nur für ein Bauteil: voll an die Ebene. Ist dieselbe Stelle auch an einer Fläche mit Wärmefalle, sagt das Pad nichts
  const own = rule('PlaneConnect', 'Voll', 0, "InComponent('X1')", { PLANECONNECTSTYLE: 'Direct' }), pour = [rec('Polygon', { ID: 0, POLYGONTYPE: 'Polygon', HATCHSTYLE: 'Solid', LAYER: 'TOP', NET: 0, ...loop(box(2, 2, 40, 30)) }), rule('PolygonConnect', 'Fläche', 1, 'All', { CONNECTSTYLE: 'Relief' })]
  const how = (l: string[]) => one(load(l, { stack: FOUR }), 'X1').pads.find(q => q.num === '20')!.join?.how
  ok(how([...base, own]) === 'solid' && how(base) === undefined && how([...base, own, ...pour]) === undefined, 'Anschluss an die Ebene je Bauteil; bei widersprüchlichen Vorgaben bleibt die der Fläche')
  const split = load([...base, rec('Polygon', { ID: 0, POLYGONTYPE: 'Split Plane', LAYER: 'PLANE1', NET: 1, ...loop(box(1, 1, 24, 39)) }), rec('Polygon', { ID: 1, POLYGONTYPE: 'Split Plane', LAYER: 'PLANE1', NET: 0, ...loop(box(26, 1, 49, 39)) })], { stack: FOUR })
  // die Pads von GND und VCC liegen jeweils in der anderen Hälfte: Auch ohne Anschluss bleibt das Kupfer der Ebene stehen
  ok(area(split, 'In1.Cu', 'VCC') > 700 && area(split, 'In1.Cu', 'GND') > 700 && split.pours!.filter(p => p.layer === 'In1.Cu').length === 2, 'geteilte Ebene: zwei Netze')
  const cut = load([...base, rec('Track', { LAYER: 'PLANE1', X1: mil(10), Y1: mil(5), X2: mil(10), Y2: mil(35), WIDTH: mil(1) })], { stack: FOUR })
  ok(!copper(cut, 'In1.Cu', 10, 20) && copper(cut, 'In1.Cu', 12, 20), 'Strich in der Ebene heißt: dort kein Kupfer')
}

console.log('Sperrflächen')
{
  const b = load([rec('Fill', { LAYER: 'TOP', KEEPOUT: true, KEEPOUTRESTRIC: 5, X1: mil(10), Y1: mil(10), X2: mil(15), Y2: mil(12), ROTATION: 0 }), rec('Region', { LAYER: 'KEEPOUT', KIND: 0, ...loop(box(20, 10, 25, 15)) }), rec('Track', { LAYER: 'KEEPOUT', X1: mil(30), Y1: mil(10), X2: mil(35), Y2: mil(10), WIDTH: mil(0.5) }), ...[[0, 0, 50, 0], [50, 0, 50, 40], [50, 40, 0, 40], [0, 40, 0, 0]].map(([a, c, d, e]) => rec('Track', { LAYER: 'KEEPOUT', X1: mil(a), Y1: mil(c), X2: mil(d), Y2: mil(e), WIDTH: mil(0.2) }))]), k = b.pourCutouts ?? []
  ok(k.length === 3, `Striche entlang der Kante sind nur der Umriss (${k.length} Sperrflächen)`)
  ok(k.find(c => c.layer === 'F.Cu')?.bans?.slice().sort().join() === 'pour,via', 'nur Vias und Flächen verboten')
  ok(k.filter(c => c.layer === '*').length === 2 && k.filter(c => c.layer === '*').every(c => ['track', 'via', 'pour', 'pad'].every(w => c.bans?.includes(w as 'track'))), 'Sperrlage: alles Kupfer auf allen Lagen verboten')
}

console.log('Regeln und Klassen')
{
  const nets = ['L', 'N', 'PE', '+12V', 'GND', 'SIG', 'USB_DP', 'USB_DN', 'HV1', 'HV2', 'DC'], cls = (name: string, kind: number, ...m: string[]) => rec('Class', { NAME: name, KIND: kind, SUPERCLASS: false, ...Object.fromEntries(m.map((x, i) => [`M${i}`, x])) })
  const lines = [
    cls('Netz', 0, 'L', 'N'), cls('HV', 0, 'HV1', 'HV2', 'DC'), cls('PWR', 0, '+12V', 'DC'), cls('Bus', 0, 'SIG', 'GND'), cls('Fein', 1, 'J1'), rec('DifferentialPair', { NAME: 'USB', POSITIVENETNAME: 'USB_DP', NEGATIVENETNAME: 'USB_DN' }),
    comp(0, 'J1', 10, 10, { PATTERN: 'FFC' }), comp(1, 'X1', 20, 10), comp(2, 'R1', 30, 10), ...[0, 1, 2].map(i => pad({ COMPONENT: i, x: 10 + 10 * i, y: 10, w: 1, h: 1, NET: 5 })),
    // absichtlich nicht in der Reihenfolge ihres Rangs
    gap('Grund', 9, 'All', 0.2), gap('Netzspannung', 1, "InNetClass('Netz')", 6), gap('HV zu PWR', 2, "InNetClass('HV')", 3, "InNetClass('PWR')"), gap('HV', 3, "(InNetClass('HV'))", 1), gap('Fein', 4, "InComponentClass('Fein')", 0.1), gap('Weit', 5, "InComponent('X1')", 1.5), gap('Raum', 6, "InRoom('Netzteil')", 2), gap('Innen', 7, "OnLayer('Bottom Layer') AND InNet('SIG')", 0.3),
    gap('Aus', 0, 'All', 99, 'All', { ENABLED: false }), rule('Width', 'Breite', 2, 'All', { MINLIMIT: mil(0.15), PREFEREDWIDTH: mil(0.25) }), rule('Width', 'Strom', 1, "InNetClass('PWR')", { MINLIMIT: mil(0.5), PREFEREDWIDTH: mil(1) }),
    rule('RoutingVias', 'Vias', 2, 'All', { MINHOLEWIDTH: mil(0.3), MINWIDTH: mil(0.6), HOLEWIDTH: mil(0.4), WIDTH: mil(0.8) }), rule('RoutingVias', 'Vias Strom', 1, "InNetClass('PWR')", { MINHOLEWIDTH: mil(0.4), MINWIDTH: mil(0.9), HOLEWIDTH: mil(0.5), WIDTH: mil(1) }),
    rule('SolderMaskExpansion', 'Lack', 2, 'All', { EXPANSION: mil(0.08) }), rule('SolderMaskExpansion', 'Vias zu', 1, 'IsVia', { EXPANSION: '-1000mil' }), rule('PasteMaskExpansion', 'Paste', 1, 'All', { EXPANSION: mil(-0.03) }), rule('BoardOutlineClearance', 'Rand', 1, 'All', { GENERICCLEARANCE: mil(0.4) }),
    rule('DiffPairsRouting', 'Paare', 1, 'All', { MOSTFREQGAP: mil(0.15), TOPLAYER_PREFWIDTH: mil(0.35) }), rule('MatchedLengths', 'Bus gleich lang', 1, "InNetClass('Bus')", { TOLERANCE: mil(2) }), rule('MinimumAnnularRing', 'Ring', 1, 'All', { MINIMUMRING: mil(0.15) }), rule('HoleToHoleClearance', 'Bohrungen', 1, 'All', { GAP: mil(0.5) }),
    rec('Via', { NET: 0, X: mil(5), Y: mil(5), DIAMETER: mil(0.6), HOLESIZE: mil(0.3) })
  ], b = load(lines, { nets }), r = rulesOf(b), nr = netRules(b), i = (n: string) => b.nets.indexOf(n), need = (x: string, y: string) => pairClearance(nr, i(x), i(y), r.clearance)
  ok(near(r.clearance, 0.2) && near(r.trackWidth, 0.15) && near(r.trackStd, 0.25) && near(r.viaDrill, 0.3) && near(r.viaDia, 0.6) && near(r.viaStd?.d, 0.8) && near(r.edge, 0.4), 'Grundregel: Abstand, Breite, Via, Rand – Minimum und Standard getrennt')
  ok(near(need('L', 'N'), 6) && near(need('L', 'PE'), 6) && near(need('HV1', 'SIG'), 1) && near(need('SIG', 'PE'), 0.2), `Rang zählt, nicht die Reihenfolge der Datei: L–PE ${need('L', 'PE')} mm, HV1–SIG ${need('HV1', 'SIG')} mm, SIG–PE ${need('SIG', 'PE')} mm`)
  ok(near(nr[i('DC')].clearance, 1) && near(nr[i('DC')].trackWidth, 0.5) && near(nr[i('+12V')].trackWidth, 0.5) && near(nr[i('HV1')].trackWidth, 0.15), `Netz in zwei Klassen: Abstand aus der einen, Breite aus der anderen („${nr[i('DC')].cls}")`)
  ok(near(nr[i('+12V')].viaDrill, 0.4) && near(nr[i('+12V')].viaDia, 0.9), 'Via der Klasse: geprüft wird gegen das Minimum, nicht gegen das übliche Maß')
  ok(warned(b, /„HV zu PWR" \(3 mm, etwa zwischen \+12V und HV\d; geprüft werden dort 1 mm\)/), 'Regel zwischen zwei Klassen wird genannt, wo die Prüfung weniger verlangt')
  ok(warned(b, /Geltungsbereich.*„Raum" \(2 mm\)/) && warned(b, /nur für bestimmte Lagen.*„Innen" \(0,3 mm\)/), 'unbekannter Geltungsbereich und Regel für eine Lage werden genannt')
  ok(!b.warnings.some(w => /99|„Aus"|„HV"|„Netzspannung"|„Grund"/.test(w)), 'abgeschaltete und abgebildete Regeln werden nicht genannt')
  ok(r.partClearance?.J1 === 0.1 && near(one(b, 'X1').pads[0].clearance, 1.5) && one(b, 'R1').pads[0].clearance === undefined && Object.keys(r.partClearance ?? {}).length === 1, 'Regel für ein Bauteil gilt nur dort: enger bei J1, weiter bei X1')
  ok(near(b.maskExpansion, 0.08) && b.vias[0].tentTop === true && b.vias[0].tentBottom === true && near(one(b, 'R1').pads[0].pasteMargin, -0.03), 'Lötstopp je Objektart, Paste')
  ok(r.diffPairs?.length === 1 && near(r.diffPairs[0].gap, 0.15) && near(r.diffPairs[0].width, 0.35) && r.lengthGroups?.[0].nets.length === 2 && near(r.lengthGroups[0].tol, 2), 'Differenzpaar und Längengruppe')
  ok(near(r.viaRing, 0.15) && near(r.holeToHole, 0.5) && r.origin === 'aus der Altium-Datei', `Restring und Bohrabstand gehen in die Prüfung ein („${r.origin}")`)
  ok(load([]).rules === undefined, 'ohne Regeln in der Datei gelten die Vorgaben des Fertigers')
}

console.log('Binärdatei')
{
  // Eigenschaften: Länge, Text, Nullbyte (Regeln mit zwei Bytes davor); Objekte: Typ, dann je Teilstück Länge und Daten
  const enc = (s: string) => Uint8Array.from([...s].map(c => c.charCodeAt(0)))
  const cat = (l: Uint8Array[]) => { const out = new Uint8Array(l.reduce((s, x) => s + x.length, 0)); let o = 0; for (const x of l) { out.set(x, o); o += x.length } return out }
  const u32 = (n: number) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n, true); return b }
  const list = (l: O[], skip = 0) => cat(l.flatMap(o => { const t = enc(props(o) + '\0'); return [new Uint8Array(skip), u32(t.length), t] }))
  const obj = (type: number, ...parts: Uint8Array[]) => cat([Uint8Array.of(type), ...parts.flatMap(p => [u32(p.length), p])])
  const block = (len: number, layer: number, net: number, comp: number, fill: (d: DataView, L: (o: number, mm: number) => void) => void) => { const b = new Uint8Array(len), d = new DataView(b.buffer); d.setUint8(0, layer); d.setUint16(3, net, true); d.setUint16(5, 0xffff, true); d.setUint16(7, comp, true); fill(d, (o, mm) => d.setInt32(o, Math.round(mm / 2.54e-6), true)); return b }
  const file = (streams: Record<string, Uint8Array>) => { const c = CFB.utils.cfb_new(); for (const [k, v] of Object.entries(streams)) CFB.utils.cfb_add(c, `/${k}/Data`, v); return new Uint8Array(CFB.write(c, { type: 'buffer' }) as ArrayBuffer) }
  const NONE = 0xffff
  // Durchsteckpad: oben 1,6 rund, innen 1,2 rund, unten 2 × 1,6 eckig, Langloch 0,8 × 1,2 hochkant
  const main = block(110, 74, 0, 0, (d, L) => { L(13, 10); L(17, 10); L(21, 1.6); L(25, 1.6); L(29, 1.2); L(33, 1.2 + 0.4); L(37, 2); L(41, 1.6); L(45, 0.8); d.setUint8(49, 1); d.setUint8(50, 1); d.setUint8(51, 2); d.setUint8(60, 1); d.setUint8(62, 1); d.setUint8(102, 2); L(90, 0.1) })
  const more = (() => { const b = new Uint8Array(651), d = new DataView(b.buffer); d.setUint8(262, 2); d.setInt32(263, Math.round(1.2 / 2.54e-6), true); d.setFloat64(267, 90, true); return b })()
  const via = (x: number, from: number, to: number, fl = 0) => obj(3, block(31, 74, 1, NONE, (d, L) => { d.setUint8(1, fl); L(13, x); L(17, 5); L(21, 0.6); L(25, 0.3); d.setUint8(29, from); d.setUint8(30, to) }))
  const track = (x: number, flag: number, bits = 0) => obj(4, block(45, 1, 1, NONE, (d, L) => { d.setUint8(2, flag); L(13, x); L(17, 20); L(21, x); L(25, 30); L(29, 0.3); d.setUint8(41, bits) }))
  const b = importAltiumPcbDoc(file({
    Board6: list([{ ...TWO, ...loop(box(0, 0, 50, 40)) }]), Nets6: list([{ NAME: 'GND' }, { NAME: 'VCC' }]),
    Components6: list([{ LAYER: 'TOP', X: mil(10), Y: mil(10), ROTATION: 0, PATTERN: 'Klemme', SOURCEDESIGNATOR: 'X1', UNIQUEID: 'ABCD' }, { LAYER: 'TOP', X: mil(20), Y: mil(10), ROTATION: 0, PATTERN: 'R', SOURCEDESIGNATOR: 'R1', UNIQUEID: 'EFGH' }]),
    PrimitiveParameters: list([{ PRIMITIVEID: 'ABCD', COUNT: 2 }, { NAME: 'LCSC', VALUE: 'C12345' }, { NAME: 'DNP', VALUE: 'No' }, { NAME: 'Mounted', VALUE: 'Through Hole' }, { PRIMITIVEID: 'EFGH', COUNT: 1 }, { NAME: 'Fitted', VALUE: 'Not Fitted' }]),
    Pads6: obj(2, Uint8Array.of(1, 65), new Uint8Array(0), new Uint8Array(0), new Uint8Array(0), main, more), Vias6: cat([via(5, 1, 32, 0x20), via(6, 1, 32)]), Tracks6: cat([track(30, 0), track(35, 2, 2)]), Rules6: list([{ RULEKIND: 'Clearance', NAME: 'Grund', PRIORITY: 1, ENABLED: true, SCOPE1EXPRESSION: 'All', SCOPE2EXPRESSION: 'All', GENERICCLEARANCE: mil(0.3) }], 2)
  }), 'Binär'), x1 = one(b, 'X1')
  const q = x1.pads[0]
  ok(q.num === 'A' && at(drillPos(q), 10, -10) && near(q.drill?.d, 0.8) && near(q.drill?.w, 1.2) && b.nets[q.net] === 'GND' && near(q.maskGrow, 0.1), 'Pad mit Langloch, Netz und eigener Lötstopp-Aufweitung')
  ok(x1.pads.length === 2 && near(x1.pads[1].size.x, 2) && x1.pads[1].layers.join() === 'B.Cu,B.Mask' && x1.pads[1].type === 'connect', 'Form je Lage auch aus der Binärdatei')
  ok(b.vias[0].tentTop === true && b.vias[0].tentBottom === false && b.vias[1].tentTop === false, 'Via-Abdeckung aus den Kennbits')
  ok(b.tracks.length === 1 && b.pourCutouts?.length === 1 && b.pourCutouts[0].bans?.join() === 'track', 'Sperrstrich verbietet nur Leiterbahnen')
  ok(near(rulesOf(b).clearance, 0.3) && x1.props.LCSC === 'C12345', 'Regeln und Parameter')
  ok(!x1.dnp && one(b, 'R1').dnp, '„nicht bestücken" aus einem Parameter am Bauteil; „DNP = No" und Montageart sind keiner')
}

console.log('Speichern als Projekt')
{
  const diff = (a: unknown, b: unknown, path = ''): string[] => a === b || (a ?? undefined) === (b ?? undefined) ? [] : a && b && typeof a === 'object' && typeof b === 'object' ? [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap(k => diff((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], path + '.' + k)) : [`${path}: ${JSON.stringify(a)?.slice(0, 40)} → ${JSON.stringify(b)?.slice(0, 40)}`]
  const a = load([
    comp(0, 'U1', 20, 20, { PATTERN: 'M3' }), pad({ COMPONENT: 0, x: 20, y: 20, w: 3, h: 3, SHAPE: 'ROUND', LAYER: 'MULTILAYER', HOLESIZE: mil(1), PADMODE: 1, BOTXSIZE: mil(4), BOTYSIZE: mil(4), BOTSHAPE: 'RECTANGLE' }), comp(1, 'NT1', 30, 20, { COMPONENTKIND: 3 }), pad({ COMPONENT: 1, x: 30, y: 20, w: 1, h: 1 }), pad({ COMPONENT: 1, NAME: '2', x: 31, y: 20, w: 1, h: 1, NET: 1 }),
    rec('ComponentBody', { COMPONENT: 0, LAYER: 'MECHANICAL13', ...loop(box(18, 18, 22, 22)), 'MODEL.MODELTYPE': 0, OVERALLHEIGHT: mil(2), BODYCOLOR3D: 255 }), rec('Polygon', { ID: 0, POLYGONTYPE: 'Polygon', HATCHSTYLE: 'Solid', LAYER: 'TOP', NET: 0, ...loop(box(2, 2, 40, 30)) }), rec('Via', { NET: 0, X: mil(5), Y: mil(5), DIAMETER: mil(0.6), HOLESIZE: mil(0.3), STARTLAYER: 'TOP', ENDLAYER: 'MID1' }),
    rule('PolygonConnect', 'M3', 1, "HasFootprint('M3')", { CONNECTSTYLE: 'Direct' }), rule('PlaneConnect', 'M3', 1, "HasFootprint('M3')", { PLANECONNECTSTYLE: 'Direct' }), rule('PolygonConnect', 'Sonst', 2, 'All', { 'THPAD.CONNECTSTYLE': 'Relief', 'SMDPAD.CONNECTSTYLE': 'Direct' }), gap('Grund', 1, 'All', 0.2), rule('MinimumAnnularRing', 'Ring', 1, 'All', { MINIMUMRING: mil(0.15) })
  ], { stack: FOUR })
  ok(!!one(a, 'U1').solids && one(a, 'NT1').netTie === true && a.pours!.some(p => p.connectSmd === 'solid') && one(a, 'U1').pads[0].join?.how === 'solid' && !!a.vias[0].span, 'Vorlage enthält Körper, Netzbrücke, SMD-Anbindung, Pad-Anschluss und Sackloch')
  const b = loadProject(saveProject({ ...a, textVars: { KUNDE: 'Muster' } })), bad = diff({ ...a, textVars: { KUNDE: 'Muster' } }, b)
  ok(!bad.length, `nichts geht beim Speichern verloren${bad.length ? ': ' + bad.slice(0, 5).join(' | ') : ''}`)
}

{ // Regel mit unklarem Geltungsbereich: Flächen halten sie vorsichtshalber ein, und das steht im Hinweis
  const b = load([rec('Polygon', { ID: 1, POLYGONTYPE: 'Polygon', HATCHSTYLE: 'Solid', LAYER: 'TOP', NET: 0, ...loop([[2, 2], [40, 2], [40, 30], [2, 30]]) }), gap('Raum', 1, "InRoom('Netzteil')", 2), gap('Grund', 2, 'All', 0.2)])
  ok(near(b.pours![0].clearance, 2) && near(rulesOf(b).clearance, 0.2) && warned(b, /„Raum" \(2 mm\)/) && warned(b, /Die Prüfung kennt sie nicht; neu gefüllte Kupferflächen halten vorsichtshalber/), 'unklarer Geltungsbereich: Kupferfläche mit dem größeren Abstand, mit Hinweis')
}

{ // Negativschrift ohne eigenen Kasten: Breite der breitesten Zeile, nicht der mit den meisten Zeichen
  const box = (text: string, trueType: boolean) => { const r = placeAltiumText({ layer: 'F.SilkS', text, at: { x: 0, y: 0 }, rot: 0, mirror: false, height: 2, stroke: 0.2, trueType, font: 'Arial', bold: false, inverted: true, margin: 0.1 } as Parameters<typeof placeAltiumText>[0]), xs = r.areas!.flatMap(a => a.outer.map(p => p.x)); return Math.max(...xs) - Math.min(...xs) }
  ok([false, true].every(t => box('iiii\nMMM', t) >= box('MMM', t) - 1e-6), `Negativschrift: Kasten fasst die breiteste Zeile (${box('iiii\nMMM', false).toFixed(2)} mm)`)
}

console.log(failed ? `\n${failed} Test(s) fehlgeschlagen` : '\nAlle Tests bestanden')
process.exit(failed ? 1 : 0)
