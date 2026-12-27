// Skizze ändern wie im CAD (Stutzen, Dehnen, Versatz, Spiegeln, Muster):  npx tsx tests/sketch-modify.ts
import { addConstraint, addEntity, addPoint, emptySketch, ent, pt, radiusOf, setDimension, status, type Sketch } from '../src/core/sketch/sketch'
import { addRect, filletPoint, profiles } from '../src/core/sketch/build'
import { circPattern, extend, mirror, offset, rectPattern, trim } from '../src/core/sketch/modify'
import type { Vec2 } from '../src/core/model'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const near = (a: number, b: number, t = 1e-5) => Math.abs(a - b) <= t
const area = (p: Vec2[]) => Math.abs(p.reduce((s, q, i) => { const r = p[(i + 1) % p.length]; return s + q.x * r.y - r.x * q.y }, 0) / 2)
const line = (s: Sketch, a: Vec2, b: Vec2) => { const p = addPoint(s, a); const q = addPoint(p.sketch, b); const l = addEntity(q.sketch, { t: 'line', a: p.id, b: q.id }); return { s: l.sketch, id: l.id, a: p.id, b: q.id } }
const lineLen = (s: Sketch, id: number) => { const e = ent(s, id)!; if (e.t !== 'line') return NaN; const a = pt(s, e.a), b = pt(s, e.b); return Math.hypot(b.x - a.x, b.y - a.y) }

console.log('Stutzen')
{
  // Kreuz: waagerechte Linie 0…40, senkrechte bei x = 10 und x = 30
  let s = emptySketch()
  const h = line(s, { x: 0, y: 0 }, { x: 40, y: 0 }); s = h.s
  const v1 = line(s, { x: 10, y: -10 }, { x: 10, y: 10 }); s = v1.s
  const v2 = line(s, { x: 30, y: -10 }, { x: 30, y: 10 }); s = v2.s
  const mid = trim(s, h.id, { x: 20, y: 0 })
  ok(mid.ok && mid.sketch.entities.length === 4, `Mittelstück stutzen: Linie zerfällt in zwei (${mid.sketch.entities.length} Elemente)`)
  const parts = mid.sketch.entities.filter(e => e.t === 'line' && e.id !== v1.id && e.id !== v2.id).map(e => lineLen(mid.sketch, e.id)).sort()
  ok(near(parts[0], 10) && near(parts[1], 10), `Reststücke 10 und 10 mm: ${parts.map(x => x.toFixed(3)).join(', ')}`)
  ok(mid.sketch.constraints.some(c => c.t === 'collinear') && mid.sketch.constraints.filter(c => c.t === 'onCurve').length === 2, 'Reststücke kollinear, neue Enden liegen auf den Schnittkanten')
  const end = trim(s, h.id, { x: 35, y: 0 })
  ok(end.ok && near(lineLen(end.sketch, h.id), 30) && end.sketch.points.every(p => p.x <= 30 + 1e-9 || p.y !== 0), 'Endstück stutzen: Linie endet an x = 30, alter Endpunkt weg')
  const lone = line(emptySketch(), { x: 0, y: 0 }, { x: 5, y: 5 })
  const del = trim(lone.s, lone.id, { x: 2, y: 2 })
  ok(del.ok && del.sketch.entities.length === 0 && del.sketch.points.length === 0, 'ohne Schnittpunkt: Element ganz entfernt')

  // Kreis, von einer Linie geschnitten → Bogen
  let c = emptySketch()
  const cp = addPoint(c, { x: 0, y: 0 }); c = cp.sketch
  const ce = addEntity(c, { t: 'circle', c: cp.id, r: 10 }); c = ce.sketch
  const cl = line(c, { x: -20, y: 5 }, { x: 20, y: 5 }); c = cl.s
  const tc = trim(c, ce.id, { x: 0, y: 10 })   // unteres Stück (y nach unten: y > 5)
  const arc = ent(tc.sketch, ce.id)
  ok(tc.ok && arc?.t === 'arc' && near(radiusOf(tc.sketch, arc!), 10), 'Kreis gestutzt → Bogen mit gleichem Radius')
  if (arc?.t === 'arc') { const a = pt(tc.sketch, arc.a), b = pt(tc.sketch, arc.b); ok(near(a.y, 5) && near(b.y, 5), 'Bogenenden auf der Schnittlinie') }
}

console.log('Dehnen')
{
  let s = emptySketch()
  const h = line(s, { x: 0, y: 0 }, { x: 20, y: 0 }); s = h.s
  const v = line(s, { x: 35, y: -10 }, { x: 35, y: 10 }); s = v.s
  const e = extend(s, h.id, { x: 18, y: 0 })
  ok(e.ok && near(lineLen(e.sketch, h.id), 35), `Linie bis zur Kante verlängert: ${lineLen(e.sketch, h.id).toFixed(3)} mm – ${e.text}`)
  ok(!extend(s, h.id, { x: 1, y: 0 }).ok, 'links liegt keine Kante: abgelehnt')
  const R = addRect(emptySketch(), { x: 0, y: 0 }, { x: 10, y: 10 })
  ok(!extend(R.sketch, R.ents[0], { x: 9, y: 0 }).ok, 'Ende an einer Ecke (zweite Linie hängt daran): abgelehnt')
}

console.log('Versatz')
{
  // Rechteck 40 × 20 mit R 3 an einer Ecke, 1 mm nach außen
  let s = addRect(emptySketch(), { x: 0, y: 0 }, { x: 40, y: 20 }).sketch
  const corner = s.points.find(p => p.x === 40 && p.y === 20)!.id
  s = filletPoint(s, corner, 3).sketch
  const ids = s.entities.map(e => e.id)
  const before = profiles(s).loops[0]
  const o = offset(s, ids, 1)
  ok(o.ok, `Versatz 1 mm: ${o.text ?? o.why}`)
  const loops = profiles(o.sketch).loops.sort((a, b) => area(b) - area(a))
  ok(loops.length === 2, `zwei geschlossene Konturen: ${loops.length}`)
  const xs = loops[0].map(p => p.x), ys = loops[0].map(p => p.y)
  ok(near(Math.min(...xs), -1) && near(Math.max(...xs), 41) && near(Math.min(...ys), -1) && near(Math.max(...ys), 21), 'äußere Kontur 42 × 22, 1 mm rundum')
  const arcs = o.sketch.entities.filter(e => e.t === 'arc').map(e => radiusOf(o.sketch, e)).sort()
  ok(arcs.length === 2 && near(arcs[0], 3) && near(arcs[1], 4, 1e-4), `Rundung außen R 4 (konzentrisch): ${arcs.map(r => r.toFixed(4)).join(', ')}`)
  ok(near(area(loops[1]), area(before), 1e-6), 'Original unverändert')
  const inn = offset(s, ids, -2)
  const li = profiles(inn.sketch).loops.sort((a, b) => area(a) - area(b))[0]
  ok(inn.ok && near(Math.min(...li.map(p => p.x)), 2) && near(Math.max(...li.map(p => p.y)), 18), 'Versatz −2 mm: nach innen')
  ok(!offset(s, ids, -4).ok, 'nach innen größer als der Radius: abgelehnt')
  // Maß des Versatzes ändern: alle Seiten wandern mit
  const dim = o.sketch.constraints.find(c => c.t === 'pointLine')!
  const ch = setDimension(o.sketch, dim.id, 2)
  const [big, small] = profiles(ch.sketch).loops.sort((a, b) => area(b) - area(a))
  const bb = (l: Vec2[]) => [Math.min(...l.map(p => p.x)), Math.max(...l.map(p => p.x)), Math.min(...l.map(p => p.y)), Math.max(...l.map(p => p.y))]
  const B = bb(big), S = bb(small)
  ok(ch.ok && near(S[0] - B[0], 2, 1e-4) && near(B[1] - S[1], 2, 1e-4) && near(S[2] - B[2], 2, 1e-4) && near(B[3] - S[3], 2, 1e-4), 'ein Versatzmaß auf 2 mm: alle Seiten wandern mit (rundum 2 mm)')
  ok(o.sketch.constraints.filter(c => c.t === 'pointLine').length === 1 && o.sketch.constraints.filter(c => c.t === 'equalOffset').length >= 2 && status(o.sketch).dof === status(s).dof, 'ein Versatzmaß, Rest „gleicher Versatz"; die Kopie bringt keinen neuen Freiheitsgrad')
  // Kreis
  let c = emptySketch(); const cp = addPoint(c, { x: 5, y: 5 }); c = cp.sketch; const ce = addEntity(c, { t: 'circle', c: cp.id, r: 1.6 }); c = ce.sketch
  const oc = offset(c, [ce.id], 0.4)
  ok(oc.ok && oc.sketch.entities.some(e => e.t === 'circle' && e.id !== ce.id && near(e.r, 2) && e.c === cp.id), 'Kreis R 1,6 → R 2 um denselben Mittelpunkt')
}

console.log('Spiegeln')
{
  let s = emptySketch()
  const ax = line(s, { x: 0, y: -20 }, { x: 0, y: 20 }); s = ax.s
  s = addConstraint(s, { t: 'vertical', l: ax.id }).sketch
  s = addConstraint(s, { t: 'fix', p: ax.a, x: 0, y: -20 }).sketch
  // Linie beginnt auf der Achse (Punkt pa liegt auf ihr)
  const l1 = line(s, { x: 0, y: -5 }, { x: 10, y: -5 }); s = l1.s
  const pa = { id: l1.a }
  s = addConstraint(s, { t: 'onCurve', p: pa.id, e: ax.id }).sketch
  const cp = addPoint(s, { x: 8, y: 6 }); s = cp.sketch
  const ci = addEntity(s, { t: 'circle', c: cp.id, r: 2 }); s = ci.sketch
  const m = mirror(s, [l1.id, ci.id], ax.id)
  ok(m.ok, `gespiegelt: ${m.text ?? m.why}`)
  const mc = m.sketch.entities.find(e => e.t === 'circle' && e.id !== ci.id)
  ok(!!mc && mc.t === 'circle' && near(pt(m.sketch, mc.c).x, -8) && near(pt(m.sketch, mc.c).y, 6), 'Kreis bei (−8|6)')
  const ml = m.sketch.entities.find(e => e.t === 'line' && e.id !== l1.id && e.id !== ax.id)
  ok(!!ml && ml.t === 'line' && ml.a === pa.id && near(pt(m.sketch, ml.b).x, -10), 'Linie: Punkt auf der Achse geteilt, Ende bei x = −10')
  ok(m.sketch.constraints.filter(c => c.t === 'symmetric').length === 2, 'zwei Symmetrie-Abhängigkeiten (Linienende, Kreismitte)')
  // Original bewegen → Spiegelbild folgt
  const fx = addConstraint(m.sketch, { t: 'distance', p: pa.id, q: cp.id, dir: 'h', v: 12, off: { x: 0, y: 0 } })
  ok(fx.ok && near(pt(fx.sketch, (mc as any).c).x, pt(fx.sketch, pa.id).x - 12, 1e-4), 'Maß am Original ändert das Spiegelbild mit')
  // Bogen: Richtung bleibt gültig
  let a = emptySketch()
  const axl = line(a, { x: 0, y: -20 }, { x: 0, y: 20 }); a = axl.s
  const c0 = addPoint(a, { x: 10, y: 0 }); a = c0.sketch
  const pA = addPoint(a, { x: 15, y: 0 }); a = pA.sketch
  const pB = addPoint(a, { x: 10, y: 5 }); a = pB.sketch
  const arc = addEntity(a, { t: 'arc', c: c0.id, a: pA.id, b: pB.id }); a = arc.sketch
  const ma = mirror(a, [arc.id], axl.id)
  const me = ma.sketch.entities.find(e => e.t === 'arc' && e.id !== arc.id)
  ok(!!me && me.t === 'arc' && (() => { const c = pt(ma.sketch, me.c), p = pt(ma.sketch, me.a), q = pt(ma.sketch, me.b); const a0 = Math.atan2(p.y - c.y, p.x - c.x); let sw = Math.atan2(q.y - c.y, q.x - c.x) - a0; while (sw <= 0) sw += 2 * Math.PI; return near(sw, Math.PI / 2) })(), 'gespiegelter Bogen überstreicht wieder 90° (nicht 270°)')
}

console.log('Rechteckiges Muster')
{
  // Befestigungsloch Ø 3,2 bei (4|4), 2 × 2 im Abstand 64 × 42
  let s = emptySketch()
  const cp = addPoint(s, { x: 4, y: 4 }); s = cp.sketch
  const ce = addEntity(s, { t: 'circle', c: cp.id, r: 1.6 }); s = ce.sketch
  s = addConstraint(s, { t: 'radius', e: ce.id, v: 1.6, show: 'd', off: { x: 6, y: 2 } }).sketch
  s = addConstraint(s, { t: 'fix', p: cp.id, x: 4, y: 4 }).sketch
  const t0 = Date.now()
  const r = rectPattern(s, [ce.id], 2, 2, 64, 42)
  ok(r.ok, `Muster: ${r.text ?? r.why} (${Date.now() - t0} ms)`)
  const cs = r.sketch.entities.filter(e => e.t === 'circle')
  const at = cs.map(e => e.t === 'circle' ? pt(r.sketch, e.c) : { x: 0, y: 0 }).map(p => `${Math.round(p.x)}|${Math.round(p.y)}`).sort()
  ok(cs.length === 4 && at.join(' ') === ['4|4', '4|46', '68|4', '68|46'].sort().join(' '), `vier Löcher: ${at.join(' ')}`)
  ok(cs.every(e => near(radiusOf(r.sketch, e), 1.6)), 'alle Ø 3,2')
  ok(status(r.sketch).dof === 0, `vollständig bestimmt: ${status(r.sketch).dof} Freiheitsgrade`)
  // Abstand ändern: 64 → 70
  const dx = r.sketch.constraints.find(c => c.t === 'distance' && c.dir === 'h')!
  const w = setDimension(r.sketch, dx.id, 70)
  const xs = w.sketch.entities.filter(e => e.t === 'circle').map(e => e.t === 'circle' ? pt(w.sketch, e.c).x : 0)
  ok(w.ok && xs.filter(x => near(x, 74, 1e-4)).length === 2, 'Abstand 70: rechte Spalte wandert nach x = 74')
  const rd = r.sketch.constraints.find(c => c.t === 'radius')!
  const d4 = setDimension(r.sketch, rd.id, 2)
  ok(d4.ok && d4.sketch.entities.filter(e => e.t === 'circle').every(e => near(radiusOf(d4.sketch, e), 2, 1e-5)), 'Durchmesser am Original ändern: alle Löcher folgen')
  // Rechteck 3 × 1
  const R = addRect(emptySketch(), { x: 0, y: 0 }, { x: 5, y: 2 })
  const rr = rectPattern(R.sketch, R.ents, 3, 1, 8, 0)
  ok(rr.ok && profiles(rr.sketch).loops.length === 3, `Rechteck 3 × 1: ${profiles(rr.sketch).loops.length} Konturen`)
}

console.log('Kreismuster')
{
  let s = emptySketch()
  const c = addPoint(s, { x: 0, y: 0 }); s = c.sketch
  const hp = addPoint(s, { x: 10, y: 0 }); s = hp.sketch
  const h = addEntity(s, { t: 'circle', c: hp.id, r: 1 }); s = h.sketch
  const r = circPattern(s, [h.id], c.id, 6)
  ok(r.ok, `Kreismuster: ${r.text ?? r.why}`)
  const cs = r.sketch.entities.filter(e => e.t === 'circle')
  const angs = cs.map(e => e.t === 'circle' ? Math.atan2(pt(r.sketch, e.c).y, pt(r.sketch, e.c).x) * 180 / Math.PI : 0).map(a => Math.round((a + 360) % 360)).sort((a, b) => a - b)
  ok(cs.length === 6 && angs.join(',') === '0,60,120,180,240,300', `sechs Löcher alle 60°: ${angs.join(',')}`)
  ok(cs.every(e => e.t === 'circle' && near(Math.hypot(pt(r.sketch, e.c).x, pt(r.sketch, e.c).y), 10, 1e-4)), 'alle auf Radius 10')
  // Teilkreis ändern: Abstand Mittelpunkt–erstes Loch
  let s2 = addConstraint(r.sketch, { t: 'fix', p: c.id, x: 0, y: 0 }).sketch
  const d = addConstraint(s2, { t: 'distance', p: c.id, q: hp.id, dir: 'a', v: 15, off: { x: 5, y: -3 } })
  ok(d.ok && r.sketch.entities.filter(e => e.t === 'circle').every(e => e.t === 'circle' && near(Math.hypot(pt(d.sketch, e.c).x, pt(d.sketch, e.c).y), 15, 1e-4)), 'Teilkreis auf 15: alle Löcher wandern mit')
  const two = circPattern(s, [h.id], c.id, 2)
  ok(two.ok && two.sketch.entities.some(e => e.t === 'circle' && near(pt(two.sketch, e.c).x, -10)), 'zwei Exemplare: gegenüber')
  const part = circPattern(s, [h.id], c.id, 3, 90)
  ok(part.ok && part.sketch.entities.some(e => e.t === 'circle' && near(pt(part.sketch, e.c).y, 10, 1e-4) && near(pt(part.sketch, e.c).x, 0, 1e-4)), 'drei Exemplare über 90°: letztes bei 90°')
}

console.log('Unmögliche Versätze und Maße')
{
  const r = addRect(emptySketch(), { x: 0, y: 0 }, { x: 40, y: 30 })
  const deep = offset(r.sketch, r.ents, -16)
  ok(!deep.ok && deep.sketch === r.sketch && /zu groß/.test(deep.why ?? ''), `16 mm nach innen bei 40 × 30 abgelehnt: ${deep.why}`)
  ok(offset(r.sketch, r.ents, -14.9).ok && offset(r.sketch, r.ents, 16).ok, '14,9 mm nach innen und 16 mm nach außen gehen')
  let L = emptySketch(); const ids: number[] = []
  for (const [x, y] of [[0, 0], [80, 0], [80, 25], [35, 25], [35, 60], [0, 60]]) { const p = addPoint(L, { x, y }); L = p.sketch; ids.push(p.id) }
  const ents = ids.map((a, i) => { const e = addEntity(L, { t: 'line', a, b: ids[(i + 1) % 6] }); L = e.sketch; return e.id })
  ok(!offset(L, ents, -20).ok && offset(L, ents, -10).ok, 'L-Form: 20 mm nach innen abgelehnt, 10 mm geht')
  let s = r.sketch
  const e0 = ent(s, r.ents[0]) as { a: number; b: number }, d = addConstraint(s, { t: 'distance', p: e0.a, q: e0.b, dir: 'a', v: 40, off: { x: 0, y: -5 } }); s = d.sketch
  for (const i of r.ents) s = filletPoint(s, (ent(s, i) as { a: number }).a, 5).sketch
  const slim = setDimension(s, d.id!, 8)
  ok(!slim.ok && slim.sketch === s && /kreuzen/.test(slim.why ?? ''), `Breite 8 mm mit viermal R 5 abgelehnt: ${slim.why}`)
  ok(setDimension(s, d.id!, 11).ok, 'Breite 11 mm geht')
}

console.log(failed ? `\n${failed} Fehler` : '\nSkizze ändern: alles in Ordnung')
if (failed) process.exit(1)
