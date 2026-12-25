// Parameter und Formeln in Bemaßungen (wie Fusion):  npx tsx tests/sketch-params.ts
import { addConstraint, emptySketch, pt, radiusOf, ent, type Sketch } from '../src/core/sketch/sketch'
import { addRect } from '../src/core/sketch/build'
import { applyParams, deleteParam, evalExpr, paramValues, parseDimInput, refsOf, setDimInput, setParam, toggleShowExpr, usages } from '../src/core/sketch/params'
import { addEntity, addPoint } from '../src/core/sketch/sketch'
import type { Board } from '../src/core/model'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const near = (a: number, b: number, t = 1e-6) => Math.abs(a - b) <= t
const val = (t: string, vars: Record<string, number> = {}) => { const r = evalExpr(t, n => vars[n]); return 'error' in r ? NaN : r.v }
const err = (t: string, vars: Record<string, number> = {}) => { const r = evalExpr(t, n => vars[n]); return 'error' in r ? r.error : '' }

console.log('Formeln')
ok(val('12,5') === 12.5 && val('20/2+3') === 13 && val('(10+2)*2 mm') === 24 && val('-3+5') === 2, '„12,5", „20/2+3", „(10+2)*2 mm", „-3+5"')
ok(val('2^3') === 8 && near(val('sqrt(16)'), 4) && val('max(3; 7; 5)') === 7 && val('min(3,5; 2)') === 2, 'Potenz, sqrt, max(3; 7; 5), min mit Dezimalkomma')
ok(near(val('sin(30)'), 0.5) && near(val('2*pi'), 2 * Math.PI) && near(val('atan(1)'), 45), 'Winkel in Grad, pi')
ok(val('breite/2 - rand', { breite: 72, rand: 3 }) === 33 && val('Länge*2', { 'Länge': 4 }) === 8, 'Namen mit Umlaut: „breite/2 - rand" = 33')
ok(/kein Parameter/.test(err('foo + 1')) && /Teilung durch 0/.test(err('1/0')) && /\)/.test(err('(1+2')) && /gibt es nicht/.test(err('blub(2)')), `Fehler verständlich: „${err('foo + 1')}"`)
ok(refsOf('breite/2 - sqrt(rand) + 5mm + pi').join(',') === 'breite,rand', 'refsOf: Funktionen, Einheiten und pi zählen nicht')
const pd = parseDimInput('Ø loch*2', n => (n === 'loch' ? 1.6 : undefined))
ok(!('error' in pd) && pd.show === 'd' && near(pd.v, 3.2) && pd.expr === 'loch*2', '„Ø loch*2": Durchmesser mit Formel')
const pr = parseDimInput('R3', () => undefined), pn = parseDimInput('Rand', n => (n === 'Rand' ? 4 : undefined))
ok(!('error' in pr) && pr.show === 'r' && pr.v === 3 && !pr.expr && !('error' in pn) && pn.v === 4 && pn.expr === 'Rand', '„R3" = Radius 3, aber „Rand" ist ein Parameter')

// Komma als Trennzeichen in min/max, wo es eindeutig ist; sonst Fehler statt einer geratenen Zahl
ok(val('min(1,2)') === 1 && val('max(3,4)') === 4 && val('min(1.5,2)') === 1.5 && val('max(1.5,2,3)') === 3 && val('min(breite,2)', { breite: 9 }) === 2 && val('min(5mm,2)') === 2, '„min(1,2)" = 1, „max(3,4)" = 4, „min(5mm,2)" = 2')
ok(val('sqrt(2,25)') === 1.5 && val('max((1,5); 1)') === 1.5 && val('min(sqrt(2,25),3)') === 1.5 && val('max(1,5; 1) + 0,5') === 2, 'Dezimalkomma bleibt in sqrt(), Klammern, mit „;" und hinter der Funktion')
ok(/mehrdeutig/.test(err('max(1,2,3)')) && /mehrdeutig/.test(err('min(breite, 2,5)', { breite: 9 })) && /genau einen/.test(err('sqrt(4;9)')) && /mindestens/.test(err('min()')), `mehrdeutiges Komma: „${err('max(1,2,3)')}"`)
{ // R, r, D und R3 als Parameternamen
  const vars: Record<string, number> = { R: 10, r: 3, D: 8, R3: 7 }, dim = (t: string, l: (n: string) => number | undefined = n => vars[n]) => { const x = parseDimInput(t, l); return 'error' in x ? 'Fehler' : `${x.show ?? '-'} ${x.v} ${x.expr ?? '-'}` }
  ok(dim('R + 1') === '- 11 R + 1' && dim('D*2') === '- 16 D*2' && dim('r / 2') === '- 1.5 r / 2' && dim('R3 + 1') === '- 8 R3 + 1' && dim('R') === '- 10 R', 'Parameter R, r, D, R3 bleiben in der Formel')
  const no = () => undefined
  ok(dim('R + 1', no) === 'Fehler' && dim('D - 2', no) === 'Fehler', '„R + 1" ohne Parameter R ist ein Fehler, nicht 1')
  ok(dim('R 3') === 'r 3 -' && dim('R(2+1)') === 'r 3 -' && dim('D 6') === 'd 6 -' && dim('R3', no) === 'r 3 -' && dim('R2,5') === 'r 2.5 -' && dim('R = 5') === 'r 5 -' && dim('Ø R') === 'd 10 R' && dim('R r*2') === 'r 6 r*2', 'R/D als Vorsatz vor Zahl, Klammer oder Name')
}

console.log('Parameter')
{
  const { values, errors } = paramValues([{ name: 'breite', expr: '72' }, { name: 'halb', expr: 'breite/2' }, { name: 'a', expr: 'b+1' }, { name: 'b', expr: 'a+1' }])
  ok(values.get('halb') === 36, 'Parameter verweisen aufeinander: halb = breite/2 = 36')
  ok(/Zirkel/.test(errors.get('a') ?? '') && errors.has('b'), `Zirkelbezug erkannt: „${errors.get('a')}"`)
}

console.log('Maße mit Formeln')
// Platine 72 × 46 als Skizze: Breite und Höhe an Parameter binden
let s: Sketch = addRect(emptySketch(), { x: 0, y: 0 }, { x: 70, y: 40 }).sketch
const [p0, p1, p2] = s.points.map(p => p.id)
s = addConstraint(s, { t: 'fix', p: p0, x: 0, y: 0 }).sketch
let r = addConstraint(s, { t: 'distance', p: p0, q: p1, dir: 'h', v: 70, off: { x: 35, y: -5 } }); s = r.sketch; const wId = r.id!
r = addConstraint(s, { t: 'distance', p: p1, q: p2, dir: 'v', v: 40, off: { x: 75, y: 20 } }); s = r.sketch; const hId = r.id!
// Loch Ø = loch, Abstand vom Rand = rand
const cp = addPoint(s, { x: 4, y: 4 }); s = cp.sketch
const ce = addEntity(s, { t: 'circle', c: cp.id, r: 1.5 }); s = ce.sketch
r = addConstraint(s, { t: 'radius', e: ce.id, v: 1.5, show: 'd', off: { x: 8, y: 0 } }); s = r.sketch; const dId = r.id!
r = addConstraint(s, { t: 'distance', p: p0, q: cp.id, dir: 'h', v: 4, off: { x: 2, y: -3 } }); s = r.sketch; const rxId = r.id!
let b: Board = { name: 't', outline: [], footprints: [], tracks: [], vias: [], layers: [], nets: [], sketches: { 'Edge.Cuts': s } } as unknown as Board

let res = setParam(b, -1, { name: 'breite', expr: '72' }); ok(res.ok, 'Parameter breite = 72'); b = res.board
res = setParam(b, -1, { name: 'hoehe', expr: 'breite*0,64' }); ok(res.ok && near(paramValues(b.params!.concat(res.board.params!.slice(-1))).values.get('hoehe')!, 46.08), 'hoehe = breite*0,64'); b = res.board
res = setParam(b, -1, { name: 'loch', expr: '3,2' }); b = res.board
res = setParam(b, -1, { name: 'rand', expr: '4' }); b = res.board
ok(!setParam(b, -1, { name: 'd12', expr: '1' }).ok && !setParam(b, -1, { name: 'sqrt', expr: '1' }).ok && !setParam(b, -1, { name: 'breite', expr: '1' }).ok && !setParam(b, -1, { name: '2x', expr: '1' }).ok, 'reservierte, doppelte und ungültige Namen abgelehnt')

res = setDimInput(b, 'Edge.Cuts', wId, 'breite'); b = res.board
const S = () => b.sketches!['Edge.Cuts']
ok(res.ok && near(pt(S(), p1).x, 72), `Breite = breite → 72 mm`)
res = setDimInput(b, 'Edge.Cuts', hId, 'hoehe'); b = res.board
ok(res.ok && near(pt(S(), p2).y, 46.08, 1e-6), 'Höhe = hoehe → 46,08 mm')
res = setDimInput(b, 'Edge.Cuts', dId, 'Ø loch'); b = res.board
ok(res.ok && near(radiusOf(S(), ent(S(), ce.id)!), 1.6), 'Loch Ø = loch → R 1,6')
res = setDimInput(b, 'Edge.Cuts', rxId, 'rand'); b = res.board
ok(res.ok && near(pt(S(), cp.id).x, 4), 'Lochabstand = rand')
// Maß auf ein anderes Maß beziehen
const halfId = addConstraint(S(), { t: 'distance', p: p0, q: cp.id, dir: 'v', v: 4, off: { x: -3, y: 2 } })
b = { ...b, sketches: { 'Edge.Cuts': halfId.sketch } }
res = setDimInput(b, 'Edge.Cuts', halfId.id!, `d${hId}/2`); b = res.board
ok(res.ok && near(pt(S(), cp.id).y, 23.04, 1e-6), `Loch mittig: d${hId}/2 = 23,04`)
ok(!setDimInput(b, 'Edge.Cuts', wId, `d${wId}+1`).ok, 'Selbstbezug abgelehnt')
ok(!setDimInput(b, 'Edge.Cuts', wId, 'breit + 1').ok, 'Tippfehler im Namen abgelehnt')

// Parameter ändern: alles folgt
res = setParam(b, 0, { name: 'breite', expr: '80' }); b = res.board
ok(res.ok && near(pt(S(), p1).x, 80) && near(pt(S(), p2).y, 51.2, 1e-6) && near(pt(S(), cp.id).y, 25.6, 1e-6), 'breite = 80: Breite 80, Höhe 51,2, Loch mittig bei 25,6')
// Umbenennen zieht alle Formeln mit
res = setParam(b, 0, { name: 'B', expr: '80' }); b = res.board
const wDim = S().constraints.find(c => c.id === wId) as { expr?: string }
ok(res.ok && wDim.expr === 'B' && b.params![1].expr === 'B*0,64', `Umbenannt: Maß „${wDim.expr}", hoehe „${b.params![1].expr}"`)
ok(usages(b, 'B').length === 2, `Verwendung von B: ${usages(b, 'B').join(', ')}`)
ok(!deleteParam(b, 0).ok && /verwendet/.test(deleteParam(b, 0).why ?? ''), 'verwendeter Parameter lässt sich nicht löschen')
// unmöglicher Wert: nichts ändert sich
const bad = setParam(b, 2, { name: 'loch', expr: '-1' })
ok(!bad.ok && bad.board === b, `negativer Durchmesser abgelehnt: „${bad.why}"`)
// Zahl statt Formel löst die Bindung
res = setDimInput(b, 'Edge.Cuts', rxId, '5'); b = res.board
ok(res.ok && !(S().constraints.find(c => c.id === rxId) as { expr?: string }).expr, 'Zahl eingetippt: Formel entfernt')
// R/Ø umschalten mit Formel
const t = toggleShowExpr(S().constraints.find(c => c.id === dId) as any)
ok(t.t === 'radius' && t.show === 'r' && t.expr === '(loch)/2', 'Ø → R: Formel wird halbiert')
ok(applyParams(b).ok && applyParams(b).changed === 0, 'nochmal rechnen ändert nichts')

console.log(failed ? `\n${failed} Fehler` : '\nParameter: alles in Ordnung')
if (failed) process.exit(1)
