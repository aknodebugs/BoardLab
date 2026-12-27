// Skizze wie im CAD (Abhängigkeiten, Bemaßung, Löser):  npx tsx tests/sketch.ts
import { addConstraint, addEntity, addPoint, drag, emptySketch, measure, parseValue, pt, radiusOf, setDimension, solve, status, mergePoints, remove, type Sketch } from '../src/core/sketch/sketch'
import { addRect, filletPoint, loopCurves, outlineToSketch, profiles, projectBoard, sketchToGraphics, sketchToOutline } from '../src/core/sketch/build'
import { roundedOutline } from '../src/core/edit/edit'
import { importBoard } from '../src/core/importBoard'
import { applyOutline, curvesOf } from '../src/core/edit/outlineShapes'
import { chainLoops, distToLoop } from '../src/core/geom'
import type { Board, Vec2 } from '../src/core/model'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const near = (a: number, b: number, t = 1e-6) => Math.abs(a - b) <= t
const area = (p: Vec2[]) => Math.abs(p.reduce((s, q, i) => { const r = p[(i + 1) % p.length]; return s + q.x * r.y - r.x * q.y }, 0) / 2)
const off = { x: 0, y: -5 }

console.log('Rechteck, Abhängigkeiten, Freiheitsgrade')
let s: Sketch = emptySketch()
const R = addRect(s, { x: 0, y: 0 }, { x: 48, y: 31 })
s = R.sketch
const [p0, p1, p2, p3] = s.points.map(p => p.id)
ok(s.entities.length === 4 && s.constraints.length === 4, 'Rechteck: 4 Linien, 2× waagerecht, 2× senkrecht')
ok(status(s).dof === 4, `4 Freiheitsgrade offen (Lage x/y, Breite, Höhe): ${status(s).dof}`)
let r = addConstraint(s, { t: 'distance', p: p0, q: p1, dir: 'h', v: 50, off })
ok(r.ok && near(pt(r.sketch, p1).x - pt(r.sketch, p0).x, 50), 'Bemaßung Breite 50 mm: Rechteck wird 50 breit')
s = r.sketch
r = addConstraint(s, { t: 'distance', p: p1, q: p2, dir: 'v', v: 30, off }); s = r.sketch
ok(r.ok && near(pt(s, p2).y - pt(s, p1).y, 30) && status(s).dof === 2, 'Höhe 30 mm, noch 2 Freiheitsgrade (Lage)')
ok(status(s).fixedEnts.size === 0, 'ohne Lage ist noch nichts vollständig bestimmt')
r = addConstraint(s, { t: 'fix', p: p0, x: 0, y: 0 }); s = r.sketch
const st = status(s)
ok(st.dof === 0 && st.fixedEnts.size === 4 && st.fixedPts.size === 4, 'Ecke fixiert: Skizze vollständig bestimmt')
const over = addConstraint(s, { t: 'distance', p: p3, q: p2, dir: 'h', v: 50, off })
ok(!over.ok && /überbestimmen/.test(over.why ?? ''), `zweite Breitenbemaßung abgelehnt: „${over.why}“`)
const drv = addConstraint(s, { t: 'distance', p: p3, q: p2, dir: 'h', v: 50, off }, { asDriven: true })
ok(drv.ok && drv.driven === true, 'als getriebene Bemaßung (Klammermaß) angelegt')
const ang = addConstraint(s, { t: 'angle', l1: s.entities[0].id, l2: s.entities[1].id, v: 45, off })
ok(!ang.ok, 'Winkel 45° zwischen waagerecht und senkrecht abgelehnt')
const wid = s.constraints.find(c => c.t === 'distance' && c.dir === 'h')!.id
const w80 = setDimension(s, wid, 80)
ok(w80.ok && near(pt(w80.sketch, p1).x, 80) && near(pt(w80.sketch, p2).x, 80) && near(pt(w80.sketch, p0).x, 0), 'Maß auf 80 geändert: rechte Seite wandert, fixierte Ecke bleibt')
ok(drag(s, [{ id: p2, to: { x: 70, y: 40 } }]) === s || near(pt(drag(s, [{ id: p2, to: { x: 70, y: 40 } }]), p2).x, 50), 'vollständig bestimmte Skizze lässt sich nicht verziehen')

console.log('Ziehen (unterbestimmt)')
{
  let t = addRect(emptySketch(), { x: 0, y: 0 }, { x: 20, y: 10 }).sketch
  const [a, , c] = t.points.map(p => p.id)
  t = drag(t, [{ id: c, to: { x: 30, y: 15 } }])
  const A = pt(t, a), C = pt(t, c)
  ok(near(C.x, 30, 1e-6) && near(C.y, 15, 1e-6), 'gezogene Ecke folgt der Maus')
  ok(near(t.points[1].y, A.y, 1e-6) && near(t.points[3].x, A.x, 1e-6), 'Rechteck bleibt rechtwinklig (waagerecht/senkrecht erhalten)')
}

console.log('Abrunden in der Skizze')
{
  const f = filletPoint(s, p2, 5)
  ok(f.ok, 'Ecke rechts unten mit R 5 abgerundet')
  const arc = f.sketch.entities.find(e => e.t === 'arc')!
  ok(!!arc && near(radiusOf(f.sketch, arc), 5, 1e-6), 'Bogen mit Radius 5')
  const c = pt(f.sketch, (arc as any).c)
  ok(near(c.x, 45, 1e-6) && near(c.y, 25, 1e-6), `Mittelpunkt bei (45|25): (${c.x.toFixed(3)}|${c.y.toFixed(3)})`)
  const pr = profiles(f.sketch)
  ok(pr.loops.length === 1 && !pr.open.length && near(area(pr.loops[0]), 1500 - (25 - Math.PI * 25 / 4), 0.05), `geschlossene Kontur, Fläche ${area(pr.loops[0]).toFixed(2)} mm²`)
  ok(f.sketch.constraints.some(k => k.t === 'radius') && f.sketch.constraints.filter(k => k.t === 'tangent').length === 2, 'Radiusbemaßung und zwei Tangenten angelegt')
  const rid = f.sketch.constraints.find(k => k.t === 'radius')!.id
  const r8 = setDimension(f.sketch, rid, 8)
  const c8 = pt(r8.sketch, (r8.sketch.entities.find(e => e.t === 'arc') as any).c)
  ok(r8.ok && near(c8.x, 42, 1e-5) && near(c8.y, 22, 1e-5), 'Radius auf 8 geändert: Mittelpunkt wandert nach (42|22), Bogen bleibt tangential')
  const d = setDimension(f.sketch, rid, 4, 'd')
  ok(d.ok && (d.sketch.constraints.find(k => k.id === rid) as any).show === 'd', 'Anzeige zwischen R und Ø umstellbar')
}

console.log('Kreise, Tangente, Gleich, Mittelpunkt, Symmetrie')
{
  let t = emptySketch()
  const c1 = addPoint(t, { x: 10, y: 10 }); t = c1.sketch
  const k1 = addEntity(t, { t: 'circle', c: c1.id, r: 4 }); t = k1.sketch
  const c2 = addPoint(t, { x: 30, y: 12 }); t = c2.sketch
  const k2 = addEntity(t, { t: 'circle', c: c2.id, r: 6 }); t = k2.sketch
  let q = addConstraint(t, { t: 'equal', e1: k1.id, e2: k2.id }); t = q.sketch
  ok(q.ok && near(radiusOf(t, t.entities[0]), radiusOf(t, t.entities[1])), 'gleiche Radien')
  q = addConstraint(t, { t: 'radius', e: k1.id, v: 3, show: 'd', off }); t = q.sketch
  ok(q.ok && near(radiusOf(t, t.entities[1]), 3), 'Ø 6 an einem Kreis: beide Kreise Ø 6')
  q = addConstraint(t, { t: 'tangent', e1: k1.id, e2: k2.id }); t = q.sketch
  const A = pt(t, c1.id), B = pt(t, c2.id)
  ok(q.ok && near(Math.hypot(A.x - B.x, A.y - B.y), 6, 1e-6), 'Kreise berühren sich außen (Abstand der Mitten = 6)')
  const a = addPoint(t, { x: 0, y: 30 }); t = a.sketch
  const b = addPoint(t, { x: 40, y: 32 }); t = b.sketch
  const l = addEntity(t, { t: 'line', a: a.id, b: b.id }); t = l.sketch
  q = addConstraint(t, { t: 'tangent', e1: l.id, e2: k2.id }); t = q.sketch
  const C2 = pt(t, c2.id), La = pt(t, a.id), Lb = pt(t, b.id)
  const dist = Math.abs((Lb.x - La.x) * (C2.y - La.y) - (Lb.y - La.y) * (C2.x - La.x)) / Math.hypot(Lb.x - La.x, Lb.y - La.y)
  ok(q.ok && near(dist, 3, 1e-6), 'Linie tangential an Kreis')
  const m = addPoint(t, { x: 18, y: 25 }); t = m.sketch
  q = addConstraint(t, { t: 'midpoint', p: m.id, l: l.id }); t = q.sketch
  const M = pt(t, m.id), La2 = pt(t, a.id), Lb2 = pt(t, b.id)
  ok(q.ok && near(M.x, (La2.x + Lb2.x) / 2) && near(M.y, (La2.y + Lb2.y) / 2), 'Punkt auf Linienmitte')
  q = addConstraint(t, { t: 'concentric', e1: k1.id, e2: k2.id })
  ok(!q.ok, 'konzentrisch zu einem berührenden Kreis gleicher Größe: Widerspruch erkannt')
}

console.log('Punkte zusammenlegen, Löschen')
{
  let t = emptySketch()
  const a = addPoint(t, { x: 0, y: 0 }); t = a.sketch
  const b = addPoint(t, { x: 10, y: 0 }); t = b.sketch
  const c = addPoint(t, { x: 10.3, y: 0.2 }); t = c.sketch
  const d = addPoint(t, { x: 10, y: 10 }); t = d.sketch
  t = addEntity(t, { t: 'line', a: a.id, b: b.id }).sketch
  t = addEntity(t, { t: 'line', a: c.id, b: d.id }).sketch
  const mg = mergePoints(t, b.id, c.id)
  ok(mg.ok && mg.sketch.points.length === 3 && mg.sketch.entities.every(e => e.t !== 'line' || e.a !== c.id && e.b !== c.id), 'Koinzidenz: zwei Endpunkte werden ein Punkt')
  const rm = remove(mg.sketch, { ents: [mg.sketch.entities[1].id] })
  ok(rm.entities.length === 1 && rm.points.length === 2, 'Linie gelöscht, frei gewordener Punkt mit')
}

{ // Zusammenlegen: nichts Entartetes bleibt stehen
  const mk = (...p: [number, number][]) => { let t = emptySketch(); const id = p.map(([x, y]) => { const a = addPoint(t, { x, y }); t = a.sketch; return a.id }); return { t, id } }
  const one = mk([0, 0], [10, 0]); one.t = addEntity(one.t, { t: 'line', a: one.id[0], b: one.id[1] }).sketch
  const m1 = mergePoints(one.t, one.id[0], one.id[1])
  ok(!m1.ok && m1.sketch === one.t && /derselben Linie/.test(m1.why ?? ''), 'beide Enden einer Linie: abgelehnt, keine Linie ohne Länge')
  // zwei Punkte waagerecht, symmetrisch zur Achse, beide auf der Achse-Linie
  const s2 = mk([0, 0], [4, 0], [2, -5], [2, 5]); const ax = addEntity(s2.t, { t: 'line', a: s2.id[2], b: s2.id[3] }); s2.t = ax.sketch
  const [p, q] = s2.id
  for (const c of [{ t: 'horizontal', p, q }, { t: 'symmetric', p, q, l: ax.id }] as const) s2.t = { ...s2.t, constraints: [...s2.t.constraints, { ...c, id: s2.t.next }], next: s2.t.next + 1 }
  const m2 = mergePoints(s2.t, p, q), at = m2.sketch.points.find(x => x.id === p)!
  ok(m2.ok && m2.sketch.constraints.length === 1 && m2.sketch.constraints[0].t === 'onCurve' && Math.abs(at.x - m2.sketch.points.find(x => x.id === s2.id[2])!.x) < 1e-3 && Math.abs(at.x) > 0.5, 'waagerecht/symmetrisch zu sich selbst: „auf der Achse" bleibt, Punkt liegt darauf')
  // Punkt auf Linie wird mit deren Ende zusammengelegt: „auf Kurve" ist erledigt; Mittelpunkt mit Ende widerspricht sich
  const s3 = mk([0, 0], [10, 0], [5, 0]), l3 = addEntity(s3.t, { t: 'line', a: s3.id[0], b: s3.id[1] }); s3.t = l3.sketch
  const m3 = mergePoints(addConstraint(s3.t, { t: 'onCurve', p: s3.id[2], e: l3.id }).sketch, s3.id[0], s3.id[2])
  ok(m3.ok && m3.sketch.constraints.length === 0, 'Punkt auf Linie → Linienende: Abhängigkeit entfällt')
  const mid = { ...s3.t, constraints: [{ id: 99, t: 'midpoint' as const, p: s3.id[2], l: l3.id }], next: 100 }
  const m4 = mergePoints(mid, s3.id[0], s3.id[2])
  ok(!m4.ok && m4.sketch === mid, 'Linienmitte mit Linienende: abgelehnt statt Linie auf Länge 0')
}

console.log('Ziehen hält freie Radien')
{
  let t = emptySketch()
  const c = addPoint(t, { x: 0, y: 0 }); t = c.sketch
  const e = addEntity(t, { t: 'circle', c: c.id, r: 5 }); t = e.sketch
  const p = addPoint(t, { x: 5, y: 0 }); t = p.sketch
  t = addConstraint(t, { t: 'onCurve', p: p.id, e: e.id }).sketch
  const r = (s: Sketch) => radiusOf(s, s.entities[0])
  const d = drag(t, [{ id: p.id, to: { x: 9, y: 0 } }])
  ok(Math.abs(r(d) - 5) < 1e-6 && Math.abs(pt(d, p.id).x - 9) < 1e-6 && Math.abs(pt(d, c.id).x - 4) < 1e-6, `Punkt am Kreis gezogen: Radius bleibt 5 (${r(d).toFixed(3)}), der Kreis wandert mit`)
  const f = drag(addConstraint(t, { t: 'fix', p: c.id, x: 0, y: 0 }).sketch, [{ id: p.id, to: { x: 9, y: 0 } }])
  ok(Math.abs(r(f) - 9) < 1e-6, `Mittelpunkt fest: dann folgt der Radius (${r(f).toFixed(3)})`)
}

console.log('Werteingabe')
ok(parseValue('12,5')?.v === 12.5 && parseValue('20/2+3')?.v === 13 && parseValue('(10+2)*2 mm')?.v === 24, '„12,5", „20/2+3", „(10+2)*2 mm"')
ok(parseValue('Ø6')?.show === 'd' && parseValue('Ø6')?.v === 6 && parseValue('R3')?.show === 'r' && parseValue('45°')?.v === 45 && parseValue('abc') === null, '„Ø6", „R3", „45°"; Unsinn wird abgelehnt')

console.log('Platine: projizieren und Umriss')
{
  const pcb = `(kicad_pcb (version 20221018) (generator test) (general (thickness 1.6)) (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (44 "Edge.Cuts" user))
  (footprint "MountingHole:MountingHole_3.2mm_M3" (layer "F.Cu") (at 5 5) (property "Reference" "H1") (attr exclude_from_pos_files)
    (pad "" np_thru_hole circle (at 0 0) (size 3.2 3.2) (drill 3.2) (layers "*.Cu" "*.Mask")))
  (gr_rect (start 0 0) (end 60 40) (stroke (width 0.1) (type default)) (fill none) (layer "Edge.Cuts")))`
  let b = importBoard('s.kicad_pcb', new TextEncoder().encode(pcb))
  b = { ...b, outline: [roundedOutline(0, 0, 60, 40, 4)] }
  const cs = loopCurves(b.outline[0])
  ok(cs.filter(c => c.t === 'arc').length === 4 && cs.filter(c => c.t === 'line').length === 4, `abgerundeter Umriss: 4 Linien + 4 Bögen erkannt (${cs.map(c => c.t[0]).join('')})`)
  const pj = projectBoard(emptySketch(), b)
  const centers = pj.sketch.entities.filter(e => e.t === 'arc').map(e => pt(pj.sketch, (e as any).c))
  ok(pj.count === 9 && centers.some(c => near(c.x, 4, 1e-4) && near(c.y, 4, 1e-4)) && centers.some(c => near(c.x, 56, 1e-4) && near(c.y, 36, 1e-4)), 'projiziert: Umriss mit Bogenmittelpunkten (4|4) … (56|36) und Bohrung M3')
  ok(pj.sketch.points.every(p => p.proj) && status(pj.sketch).dof === 0, 'projizierte Geometrie ist fest')
  const hole = pj.sketch.entities.find(e => e.t === 'circle')!
  ok(near(radiusOf(pj.sketch, hole), 1.6) && near(pt(pj.sketch, (hole as any).c).x, 5), 'Bohrung Ø 3,2 bei (5|5)')
  const ed = outlineToSketch(b)
  ok(ed.constraints.filter(c => c.t === 'horizontal').length === 2 && ed.constraints.filter(c => c.t === 'vertical').length === 2 && ed.constraints.filter(c => c.t === 'tangent').length === 8, 'Umriss bearbeitbar übernommen: 2× waagerecht, 2× senkrecht, 8× tangential')
  const top = ed.entities.find(e => e.t === 'line' && Math.abs(pt(ed, e.a).y) < 1e-6 && Math.abs(pt(ed, e.b).y) < 1e-6)!
  const dd = addConstraint(ed, { t: 'distance', p: (top as any).a, q: (top as any).b, dir: 'h', v: 52, off })
  const grown = setDimension(dd.sketch, dd.id!, 60)
  ok(grown.ok && grown.sketch.entities.filter(e => e.t === 'arc').every(e => near(radiusOf(grown.sketch, e), 4, 1e-6)), 'Länge 52 → 60 geändert: die Eckradien R 4 bleiben (ohne eigenes Maß)')
  const back = sketchToOutline(b, ed)
  ok(back.ok && near(area(back.board.outline[0]), area(b.outline[0]), 0.05), `zurück als Umriss: gleiche Fläche (${back.text})`)
  // Rechteck mit Ausschnitt-Kreis
  let t = addRect(emptySketch(), { x: 0, y: 0 }, { x: 30, y: 20 }).sketch
  const cc = addPoint(t, { x: 15, y: 10 }); t = cc.sketch
  t = addEntity(t, { t: 'circle', c: cc.id, r: 3 }).sketch
  const o = sketchToOutline(b, t)
  ok(o.ok && o.board.outline.length === 2 && near(area(o.board.outline[0]), 600, 1e-6), 'Rechteck + Kreis: Umriss und Ausschnitt')
  const g = sketchToGraphics(b, t, 'F.SilkS')
  ok(g.count === 5 && g.board.graphics.filter(x => x.layer === 'F.SilkS').length === 5, 'auf den Bestückungsdruck: 4 Linien + 1 Kreis')
  const g2 = sketchToGraphics(g.board, t, 'F.SilkS')
  ok(g2.board.graphics.filter(x => x.layer === 'F.SilkS').length === 5, 'erneut fertigstellen ersetzt die alte Skizzengrafik')
  // offene Kontur
  const open = sketchToOutline(b, remove(t, { ents: [t.entities[0].id] }))
  ok(open.ok && /nicht geschlossen/.test(open.text), `offene Linien gemeldet: ${open.text}`)
}

console.log('Freie Formen bleiben, wie sie sind')
{
  const N = 160, form = (f: (t: number) => [number, number]): Vec2[] => Array.from({ length: N }, (_, i) => { const [x, y] = f(2 * Math.PI * i / N); return { x: +x.toFixed(4), y: +y.toFixed(4) } }).filter((p, i, l) => i === 0 || Math.hypot(p.x - l[i - 1].x, p.y - l[i - 1].y) > 0.1)
  const forms: [string, Vec2[]][] = [
    ['Herz', form(t => [32 * Math.sin(t) ** 3, -2 * (13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t))])],
    ['Bohne', form(t => { const r = 25 + 6 * Math.cos(2 * t) + 2 * Math.sin(3 * t); return [r * Math.cos(t), r * Math.sin(t)] })],
    ['Tropfen', form(t => [30 * Math.cos(t), 20 * Math.sin(t) * Math.sin(t / 2) ** 1.5])],
    ['fast rund', form(t => [40.2 * Math.cos(t), 39.8 * Math.sin(t)])]
  ]
  const apart = (a: Vec2[], b: Vec2[]) => Math.max(...a.map(p => distToLoop(p, b)), ...b.map(p => distToLoop(p, a)))
  for (const [name, l] of forms) {
    const xs = l.map(p => p.x), ys = l.map(p => p.y)
    const b = { footprints: [], graphics: [], warnings: [], tracks: [], vias: [], nets: [''], outline: [l], bbox: { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) } } as unknown as Board
    const back = sketchToOutline(b, outlineToSketch(b)), d = apart(l, back.board.outline[0]), e = apart(l, chainLoops(curvesOf(l))[0])
    ok(back.ok && d < 0.05 && e < 0.05, `${name}: über die Skizze ${d.toFixed(3)} mm, als Bögen ${e.toFixed(3)} mm neben dem Umriss`)
    const cut = applyOutline(b, null, [[{ t: 'circle', c: { x: 0, y: 0 }, r: 2, w: 0.1, fill: false }]])
    ok(cut.outline.length === 2 && JSON.stringify(cut.outline[0]) === JSON.stringify(l), `${name}: nur ein Loch gesetzt, der Rand bleibt Punkt für Punkt`)
  }
}

console.log('Maße, die gerade 0 sind')
{
  const P = (k: Sketch, x: number, y: number) => addPoint(k, { x, y })
  const a = P(emptySketch(), 0, 0), b = P(a.sketch, 20, 0), l = addEntity(b.sketch, { t: 'line', a: a.id, b: b.id }), c = P(l.sketch, 10, 0)
  const pl = addConstraint(c.sketch, { t: 'pointLine', p: c.id, l: l.id, v: 5, off }, { asDriven: true })
  ok(pl.ok && !pl.driven && near(measure(pl.sketch, pl.sketch.constraints[0]), 5), 'Punkt liegt auf der Linie: Abstand 5 mm wird angenommen')
  const q = P(l.sketch, 0, 10), h = addConstraint(q.sketch, { t: 'distance', p: a.id, q: q.id, dir: 'h', v: 5, off }, { asDriven: true })
  ok(h.ok && !h.driven && near(measure(h.sketch, h.sketch.constraints[0]), 5), 'Punkte senkrecht übereinander: waagerechter Abstand 5 mm wird angenommen')
  const z = P(l.sketch, 0, 0), y = addConstraint(z.sketch, { t: 'distance', p: a.id, q: z.id, dir: 'a', v: 5, off }, { asDriven: true })
  ok(y.ok && !y.driven && near(measure(y.sketch, y.sketch.constraints[0]), 5), 'zwei Punkte aufeinander: Abstand 5 mm wird angenommen')
  const e = P(q.sketch, 20, 10), k = addEntity(e.sketch, { t: 'line', a: q.id, b: e.id }), w = addConstraint(k.sketch, { t: 'angle', l1: l.id, l2: k.id, v: 30, off }, { asDriven: true })
  ok(w.ok && !w.driven && near(measure(w.sketch, w.sketch.constraints[0]), 30, 1e-4), 'parallele Linien: Winkel 30° wird angenommen')
  const twice = addConstraint(pl.sketch, { t: 'pointLine', p: c.id, l: l.id, v: 6, off })
  ok(!twice.ok && /überbestimmen/.test(twice.why ?? ''), 'zweites Maß an derselben Stelle bleibt überbestimmt')
}

console.log('Messen')
ok(near(measure(s, s.constraints.find(c => c.t === 'distance')!), 50), 'Messwert einer Bemaßung')
ok(solve(s).ok, 'Skizze löst sich')

console.log(failed ? `\n${failed} FEHLER` : '\nSkizze: alles in Ordnung')
process.exit(failed ? 1 : 0)
