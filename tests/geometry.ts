// Geometrie-Grundlagen: Bögen und Kreise, Flächen mit Löchern, Platinenumriss, Pads und Restringe
//   npx tsx tests/geometry.ts
import { add, arcPoints, boardOutline, capsule, chainLoops, circlePoints, customPad, distToLoop, distToSegment, drillAxis, drillOutline, evenOdd, growPoly, innerPoint, keyhole, offsetLoops, padOutline, padPolygon, padRing, pointInPoly, polyArea, rotate, shapeAreas, splitKeyhole, unionPolys, uniteAreas } from '../src/core/geom'
import { Raster } from '../src/core/raster'
import type { Pad, Shape, Vec2 } from '../src/core/model'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FEHLER '} ${m}`); if (!c) failed++ }
const near = (a: number, b: number, tol = 1e-6) => Math.abs(a - b) <= tol
const area = (l: Vec2[]) => Math.abs(polyArea(l))
const box = (x0: number, y0: number, x1: number, y1: number): Vec2[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]
const line = (a: Vec2, b: Vec2): Shape => ({ t: 'line', a, b, w: 0.1 })
const P = (x: number, y: number): Vec2 => ({ x, y })
/** Fläche im Raster nach der Gerade-ungerade-Regel (mm²), 0,05 mm je Pixel */
const filled = (rings: Vec2[][], w = 40, h = 40) => { const r = new Raster(w * 20, h * 20, 0, 0, 20); r.fillRings(rings); let n = 0; for (const v of r.data) n += v; return n / 400 }
/** fester Zufall: gleiche Fälle bei jedem Lauf */
const random = (seed: number) => () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff }

console.log('Bögen und Kreise')
{
  // Größter Abstand der Sehnen vom wahren Kreis, dazu die Ecken selbst
  const off = (pts: Vec2[], c: Vec2, r: number, closed: boolean) => {
    let worst = 0
    for (let i = closed ? 0 : 1; i < pts.length; i++) { const a = pts[(i + pts.length - 1) % pts.length], b = pts[i], m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; worst = Math.max(worst, Math.abs(Math.hypot(m.x - c.x, m.y - c.y) - r), Math.abs(Math.hypot(b.x - c.x, b.y - c.y) - r)) }
    return worst
  }
  let arc = 0, circle = 0, ends = true, side = true
  const c = P(123.4, -56.7), rnd = random(7)
  for (const r of [0.05, 0.1, 0.3, 1, 5, 20, 100, 800]) {
    circle = Math.max(circle, off(circlePoints(c, r), c, r, true))
    for (let k = 0; k < 12; k++) {
      const t0 = rnd() * 6.28, sweep = (rnd() < 0.5 ? -1 : 1) * (0.05 + rnd() * 6), at = (t: number) => P(c.x + r * Math.cos(t), c.y + r * Math.sin(t)), a = at(t0), m = at(t0 + sweep / 2), b = at(t0 + sweep)
      const pts = arcPoints(a, m, b, 1e9)
      arc = Math.max(arc, off(pts, c, r, false))
      ends &&= pts[0] === a && pts[pts.length - 1] === b
      // der Bogen läuft über m, nicht über die Gegenseite
      side &&= Math.min(...pts.slice(1).map((q, i) => distToSegment(m, pts[i], q))) < 0.0011
    }
  }
  ok(arc <= 0.00101, `Bogen von 0,05 bis 800 mm Radius: Sehnen höchstens ${(arc * 1000).toFixed(2)} µm daneben`)
  ok(circle <= 0.00101, `Kreis: Sehnen höchstens ${(circle * 1000).toFixed(2)} µm daneben`)
  ok(ends && side, 'Bogen beginnt und endet genau an seinen Punkten und läuft über den mittleren')
  const q = circlePoints(P(10, 20), 3)
  ok(near(Math.min(...q.map(p => p.x)), 7) && near(Math.max(...q.map(p => p.x)), 13) && near(Math.min(...q.map(p => p.y)), 17) && near(Math.max(...q.map(p => p.y)), 23), 'äußerste Punkte des Kreises stimmen genau')
  ok(arcPoints(P(0, 0), P(5, 0), P(10, 0)).length === 2, 'drei Punkte auf einer Geraden: Strecke')
  const flat = arcPoints(P(100, 100), P(105, 100.00001), P(110, 100), 1e9)
  ok(flat.every(p => Math.abs(p.y - 100) < 1.2e-5), 'fast gerader Bogen (Radius über 1 km) bleibt fast gerade')
  const whole = arcPoints(P(10, 0), P(-10, 0), P(10, 0), 1e9)
  ok(near(area(whole), Math.PI * 100, 0.1), `Bogen mit gleichem Anfang und Ende ist ein voller Kreis (${area(whole).toFixed(1)} mm²)`)
}

console.log('Pads')
{
  const pad = (shape: string, w: number, h: number, rratio = 0.25) => padPolygon(P(0, 0), P(w, h), 0, shape, rratio)
  ok(near(area(pad('circle', 2, 2)), Math.PI, 0.005) && near(area(pad('oval', 3, 1)), 2 + Math.PI / 4, 0.003), 'rundes und ovales Pad: Fläche')
  ok(near(area(pad('roundrect', 2, 1, 0.25)), 2 - (4 - Math.PI) * 0.0625, 0.001), 'abgerundetes Pad: Fläche')
  // jeder Punkt des Umrisses liegt auf der wahren Form, jede Kantenmitte höchstens 1 µm daneben
  const o = pad('roundrect', 2, 1, 0.25), wahr = (p: Vec2) => { const x = Math.max(0, Math.abs(p.x) - 0.75), y = Math.max(0, Math.abs(p.y) - 0.25); return x && y ? Math.abs(Math.hypot(x, y) - 0.25) : Math.min(Math.abs(Math.abs(p.x) - 1), Math.abs(Math.abs(p.y) - 0.5)) }
  ok(o.every((p, i) => { const q = o[(i + 1) % o.length]; return wahr(p) < 1e-9 && wahr({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }) < 0.00101 }), 'abgerundetes Pad: Rundung auf 1 µm genau')
  const grown = padPolygon(P(0, 0), P(2, 1), 0, 'roundrect', 0.25, 0.1)
  ok(near(Math.max(...grown.map(p => p.x)), 1.1) && near(area(grown), 2.2 * 1.2 - (4 - Math.PI) * 0.35 * 0.35, 0.002), 'aufgeweitetes Pad: Eckenradius wächst mit')
  ok(!padPolygon(P(0, 0), P(1, 1), 0, 'rect', 0, -0.6).length, 'um mehr als seine halbe Breite verkleinert: nichts bleibt')
  // Drehung gegen den Uhrzeigersinn am Bildschirm: die rechte Kante zeigt danach nach oben
  const r90 = padPolygon(P(5, 5), P(4, 1), 90, 'rect', 0)
  ok(near(Math.min(...r90.map(p => p.y)), 3) && near(Math.max(...r90.map(p => p.x)), 5.5), 'gedrehtes Pad')
}
{
  const thru = (size: Vec2, drill: Pad['drill'], more: Partial<Pad> = {}): Pad => ({ num: '1', type: 'thru', shape: 'oval', at: P(10, 10), local: P(0, 0), rot: 0, rratio: 0, size, drill, layers: ['F.Cu', 'B.Cu'], net: 1, ...more })
  /** Restring nachgemessen: kleinster Abstand der Bohrungswand vom Padrand */
  const real = (p: Pad) => { const o = padOutline(p); return Math.min(...drillOutline(p, 0, 720).map(q => pointInPoly(q.x, q.y, o) ? distToLoop(q, o) : -distToLoop(q, o))) }
  const cases: [string, Pad, number][] = [
    ['Rundloch', thru(P(1.6, 1.6), { d: 1 }, { shape: 'circle' }), 0.3],
    ['Langloch längs, Ende enger als die Seite', thru(P(1, 2.1), { d: 0.6, w: 1.9 }), 0.1],
    ['Langloch quer zum Pad', thru(P(2, 1), { d: 0.6, w: 0.9 }), 0.05],
    ['Langloch quer zum Pad, gedreht', thru(P(2, 1), { d: 0.6, w: 0.9 }, { rot: 30 }), 0.05],
    ['rechteckiges Pad', thru(P(3, 2), { d: 1 }, { shape: 'rect' }), 0.5],
    ['versetzte Bohrung', thru(P(2, 2), { d: 1, off: P(0.3, 0) }, { shape: 'rect' }), 0.2],
    ['versetzte Bohrung, gedreht', thru(P(3, 2), { d: 1, off: P(0.8, 0) }, { shape: 'rect', rot: 90 }), 0.2],
    ['Bohrung ragt aus dem Pad', thru(P(2, 2), { d: 1, off: P(0.7, 0) }, { shape: 'rect' }), -0.2]
  ]
  for (const [name, p, want] of cases) ok(near(padRing(p), want, 0.002) && near(real(p), want, 0.003), `Restring ${name}: ${padRing(p).toFixed(3)} mm (nachgemessen ${real(p).toFixed(3)})`)
  // eigene Form mit Taille: Die engste Stelle liegt zwischen den Enden des Langlochs
  const waist: Vec2[] = [P(-3, -1), P(-0.2, -1), P(0, -0.45), P(0.2, -1), P(3, -1), P(3, 1), P(-3, 1)]
  const w = thru(P(6, 2), { d: 4, w: 0.6 }, customPad(waist))
  ok(near(padRing(w), 0.15, 0.002), `Restring eigene Form mit Taille: ${padRing(w).toFixed(3)} mm`)
  ok(padRing({ ...cases[0][1], type: 'smd', drill: undefined }) === Infinity, 'SMD-Pad hat keinen Restring')
  // Langloch: Achse und Umriss
  const sl = thru(P(2, 4), { d: 1, w: 3 }, { rot: 90 }), ax = drillAxis(sl)
  ok(near(ax.r, 0.5) && near(Math.abs(ax.a.x - ax.b.x), 2) && near(ax.a.y, ax.b.y) && near(area(drillOutline(sl)), 2 + Math.PI / 4, 0.003), 'Langloch: Fräsweg und Umriss folgen der Drehung')
  const cap = capsule(P(0, 0), P(3, 4), 0.5)
  ok(near(area(cap), 5 + Math.PI / 4, 0.003) && capsule(P(1, 1), P(1, 1), 0.5).length > 8, 'Strecke mit runden Enden')
}

console.log('Flächen mit Löchern')
{
  const outer = box(0, 0, 30, 20), a = box(5, 5, 10, 10), b = box(15, 5, 20, 10), c = circlePoints(P(25, 15), 2)
  const k = keyhole(outer, [b, c, a])
  ok(near(area(k), 600 - 50 - area(c), 1e-9), 'Schlitze ändern die Fläche nicht')
  ok(near(filled([k]), filled([outer, a, b, c]), 0.2), 'gefüllt wie Außenkontur und Löcher getrennt')
  const parts = splitKeyhole(k)
  ok(parts.length === 4 && [600, 25, 25, area(c)].every(v => parts.some(p => near(area(p), v, 1e-9))), 'zurück zerlegt: Außenkontur und drei Löcher mit ihren Flächen')
  ok(near(area(keyhole(outer.slice().reverse(), [a, b.slice().reverse()])), 550, 1e-9), 'Umlaufsinn der Löcher spielt keine Rolle')
  ok(keyhole(outer) === outer && keyhole(outer, [[P(1, 1), P(2, 2)]]) === outer && splitKeyhole(outer).length === 1, 'ohne Löcher bleibt alles, wie es ist')
  // Löcher in einer Reihe: Der Schlitz endet an der Ecke des Nachbarn und läuft nicht an dessen Kante entlang
  const row = keyhole(outer, [box(5, 5, 8, 9), box(11, 5, 14, 9), box(17, 9, 20, 12), box(23, 9, 26, 12)])
  const overlap = (l: Vec2[]) => {
    // Strecken, die sich ein Stück weit decken, ohne dieselbe Strecke zu sein (das weisen manche CAM-Programme ab)
    let n = 0
    const segs = l.map((p, i) => [p, l[(i + 1) % l.length]] as const).filter(([p, q]) => Math.hypot(p.x - q.x, p.y - q.y) > 1e-9), same = (p: Vec2, q: Vec2) => near(p.x, q.x, 1e-9) && near(p.y, q.y, 1e-9)
    for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) {
      const [p, q] = segs[i], [u, v] = segs[j]
      if ((same(p, u) && same(q, v)) || (same(p, v) && same(q, u))) continue
      const inside = (m: Vec2, s: Vec2, e: Vec2) => distToSegment(m, s, e) < 1e-9 && !same(m, s) && !same(m, e), par = Math.abs((q.x - p.x) * (v.y - u.y) - (q.y - p.y) * (v.x - u.x)) < 1e-9
      if (par && ([p, q].some(m => inside(m, u, v)) || [u, v].some(m => inside(m, p, q)))) n++
    }
    return n
  }
  ok(overlap(row) === 0 && near(area(row), 600 - 24 - 18, 1e-9) && splitKeyhole(row).length === 5, 'Löcher auf gleicher Höhe: Schlitze decken sich nicht mit Lochkanten')
  // viele zufällige Löcher: Fläche, Füllung und Zerlegung müssen immer aufgehen
  const rnd = random(3), holes: Vec2[][] = []
  for (let i = 0; i < 400 && holes.length < 60; i++) {
    const x = Math.round(rnd() * 34 + 2), y = Math.round(rnd() * 34 + 2), w = 0.5 + Math.round(rnd() * 3) / 2, hole = rnd() < 0.5 ? circlePoints(P(x, y), w / 2, 12) : box(x - w / 2, y - w / 2, x + w / 2, y + w / 2)
    if (holes.every(h => Math.max(...hole.map(p => distToLoop(p, h))) > 0 && !h.some(p => pointInPoly(p.x, p.y, hole)) && !hole.some(p => pointInPoly(p.x, p.y, h) || distToLoop(p, h) < 0.2))) holes.push(hole)
  }
  const big = box(0, 0, 38, 38), kb = keyhole(big, holes), sp = splitKeyhole(kb), want = 38 * 38 - holes.reduce((s, h) => s + area(h), 0)
  ok(holes.length >= 40 && near(area(kb), want, 1e-6) && near(filled([kb]), filled([big, ...holes]), 0.5), `${holes.length} zufällige Löcher: Fläche und Füllung stimmen`)
  ok(sp.length === holes.length + 1 && near(area(sp[0]), 38 * 38, 1e-6) && near(sp.slice(1).reduce((s, h) => s + area(h), 0), holes.reduce((s, h) => s + area(h), 0), 1e-6), 'und lassen sich genau zurückzerlegen')
  // Eine KiCad-Füllung mit sehr vielen Löchern darf den Import nicht aufhalten
  const lots: Vec2[][] = []; for (let i = 0; i < 40; i++) for (let j = 0; j < 40; j++) lots.push(circlePoints(P(i * 2 + 1, j * 2 + 1), 0.4, 24))
  const t0 = Date.now(), kl = keyhole(box(0, 0, 80, 80), lots), t1 = Date.now(), sl = splitKeyhole(kl), t2 = Date.now()
  ok(sl.length === 1601 && t2 - t0 < 4000, `1600 Löcher: angebunden in ${t1 - t0} ms, zerlegt in ${t2 - t1} ms`)
}
{
  // Loch, das aus der Fläche herausragt oder ganz daneben liegt, darf dort kein Kupfer erzeugen
  const outer = box(5, 5, 20, 20)
  for (const [name, hole, want] of [['über den linken Rand', box(2, 8, 10, 12), 225 - 20], ['über den rechten Rand', box(15, 8, 25, 12), 225 - 20], ['ganz daneben', box(25, 5, 30, 10), 225]] as [string, Vec2[], number][]) {
    const l = keyhole(outer, [hole])
    ok(near(filled([l]), want, 0.3), `Loch ragt ${name}: ${filled([l]).toFixed(1)} mm² Kupfer (richtig ${want})`)
  }
}
{
  // drei Ebenen: Fläche, Loch, Insel darin, Loch in der Insel
  const loops = [box(0, 0, 30, 30), box(5, 5, 25, 25), box(8, 8, 22, 22), box(12, 12, 18, 18)], e = evenOdd(loops)
  ok(e.length === 2 && e.every(x => x.holes.length === 1) && near(e.reduce((s, x) => s + area(x.outer) - area(x.holes[0]), 0), 900 - 400 + 196 - 36, 1e-6), 'verschachtelte Konturen: zwei Flächen mit je einem Loch')
  ok(evenOdd([loops[0]])[0].outer === loops[0], 'einzelne Kontur bleibt unverändert')
  const u = uniteAreas([{ outer: box(0, 0, 10, 10), holes: [box(2, 2, 8, 8)] }], [box(4, 0, 6, 10)])
  ok(u.length === 1 && u[0].holes.length === 2 && near(area(u[0].outer) - u[0].holes.reduce((s, h) => s + area(h), 0), 100 - 36 + 12, 1e-6), 'Steg quer durch ein Loch teilt es in zwei')
  const un = unionPolys([box(0, 0, 4, 4), box(2, 2, 6, 6).reverse(), box(1, 1, 2, 2)])
  ok(un.length === 1 && near(area(un[0]), 28, 1e-6), 'Vereinigung sich überdeckender Vielecke')
  const thin = offsetLoops([[P(0, 0), P(20, 0), P(20, 5), P(10, 5), P(10, 5.4), P(0, 5.4)]], 0.5, true)
  ok(thin.length === 1 && area(thin[0]) > 98, 'Öffnen lässt breite Teile stehen')
  ok(offsetLoops([box(0, 0, 20, 0.8)], 0.5, true).length === 0, 'Öffnen entfernt, was schmaler als das Doppelte ist')
}
{
  const ring = keyhole(box(0, 0, 20, 20), [box(6, 6, 14, 14)])
  const s = growPoly(ring, -1), g = growPoly(ring, 1), closed = growPoly(ring, 5)
  ok(splitKeyhole(s).length === 2 && near(area(s), 18 * 18 - 100, 1) && near(filled([s.map(p => add(p, P(5, 5)))]), 18 * 18 - 100, 1.5), `Ring verkleinert: bleibt ein Ring (${area(s).toFixed(1)} mm²)`)
  ok(splitKeyhole(g).length === 2 && near(area(g), 22 * 22 - 0.86 - 36, 0.3), `Ring aufgeweitet: Loch wird kleiner (${area(g).toFixed(1)} mm²)`)
  ok(splitKeyhole(closed).length === 1, 'weit genug aufgeweitet: das Loch schließt sich')
  ok(growPoly(ring, 0) === ring && growPoly(ring, -1) === s && !growPoly(box(0, 0, 2, 2), -1.5).length, 'ohne Maß unverändert, gleiches Maß aus dem Speicher, zu weit verkleinert: leer')
  const g2 = growPoly(circlePoints(P(0, 0), 2), 0.5)
  ok(g2.every((p, i) => { const q = g2[(i + 1) % g2.length]; return Math.abs(Math.hypot((p.x + q.x) / 2, (p.y + q.y) / 2) - 2.5) < 0.0025 }), 'aufgeweiteter Kreis bleibt auf 2,5 µm rund')
}
{
  const good = (poly: Vec2[], min: number, name: string) => { const p = innerPoint(poly); ok(pointInPoly(p.x, p.y, poly) && distToLoop(p, poly) >= min, `${name}: Punkt ${distToLoop(p, poly).toFixed(2)} mm im Kupfer`) }
  good(box(0, 0, 10, 4), 1.99, 'Rechteck')
  good([P(0, 0), P(10, 0), P(10, 10), P(8, 10), P(8, 2), P(2, 2), P(2, 10), P(0, 10)], 0.9, 'U-Form (Schwerpunkt liegt daneben)')
  good(keyhole(box(0, 0, 10, 10), [box(2, 2, 8, 8)]), 0.9, 'Ring (Schwerpunkt liegt im Loch)')
  good(circlePoints(P(3, 3), 1, 60000), 0.99, 'Umriss mit 60 000 Ecken')
  const many = circlePoints(P(3, 3), 1, 200000), pm = innerPoint(many)
  ok(near(pm.x, 3, 1e-6) && near(pm.y, 3, 1e-6), 'Umriss mit 200 000 Ecken')
}

console.log('Platinenumriss')
{
  const rect = (x0: number, y0: number, x1: number, y1: number) => box(x0, y0, x1, y1).map((p, i, l) => line(p, l[(i + 1) % 4]))
  const of = (s: Shape[]) => boardOutline(chainLoops(s)), total = (o: Vec2[][]) => area(o[0] ?? []) - o.slice(1).reduce((n, h) => n + area(h), 0)
  const plain = of([...rect(0, 0, 40, 30), ...rect(5, 5, 10, 10)])
  ok(plain.outline.length === 2 && !plain.other && near(total(plain.outline), 1200 - 25), 'Rechteck mit Ausschnitt')
  // jede Kante zweimal, die Kopie rückwärts – auch Bögen
  const arcs: Shape[] = [line(P(3, 0), P(37, 0)), { t: 'arc', a: P(37, 0), m: P(37 + 3 * Math.SQRT1_2, 3 - 3 * Math.SQRT1_2), b: P(40, 3), w: 0.1 }, line(P(40, 3), P(40, 30)), line(P(40, 30), P(0, 30)), line(P(0, 30), P(0, 3)), { t: 'arc', a: P(0, 3), m: P(3 - 3 * Math.SQRT1_2, 3 - 3 * Math.SQRT1_2), b: P(3, 0), w: 0.1 }]
  const back = (s: Shape): Shape => s.t === 'line' ? { ...s, a: s.b, b: s.a } : s.t === 'arc' ? { ...s, a: s.b, b: s.a } : s, single = of(arcs)
  ok(single.outline.length === 1 && near(total(single.outline), 1200 - (4 - Math.PI) * 9 / 2, 0.02), 'Umriss mit runden Ecken')
  for (const [name, copy] of [['gleich herum', arcs], ['rückwärts', arcs.map(back)], ['um 0,4 µm versetzt', arcs.map(s => s.t === 'line' ? { ...s, a: add(s.a, P(4e-4, 0)), b: add(s.b, P(4e-4, 0)) } : s.t === 'arc' ? { ...s, a: add(s.a, P(4e-4, 0)), m: add(s.m, P(4e-4, 0)), b: add(s.b, P(4e-4, 0)) } : s)]] as [string, Shape[]][]) {
    const d = of([...arcs, ...copy])
    ok(d.outline.length === 1 && !d.other && near(total(d.outline), total(single.outline), 0.05), `Kanten doppelt gezeichnet, Kopie ${name}: ein Umriss`)
  }
  // Rundung auf der Grenze: 0,5 µm hin oder her durch Rechenrauschen
  const noisy = rect(0.0005, 0.0005, 20.0005, 10.0005), jitter = noisy.map(s => s.t === 'line' ? { ...s, a: add(s.a, P(-1e-12, 1e-12)), b: add(s.b, P(-1e-12, 1e-12)) } : s)
  ok(of([...noisy, ...jitter]).outline.length === 1 && near(total(of([...noisy, ...jitter]).outline), 200, 1e-3), 'doppelte Kanten mit Rechenrauschen')
  // geschlossene Formen doppelt: Die Kopie des Umrisses ist kein Ausschnitt, die des Ausschnitts kein zweiter
  const round: Shape = { t: 'circle', c: P(20, 20), r: 15, w: 0.1, fill: false }, hole: Shape = { t: 'circle', c: P(20, 20), r: 3, w: 0.1, fill: false }
  const dc = of([round, { ...round }, hole, { ...hole }])
  ok(dc.outline.length === 2 && near(total(dc.outline), Math.PI * (225 - 9), 0.2), `runde Platine mit Loch, beides doppelt gezeichnet: ${total(dc.outline).toFixed(1)} mm²`)
  const poly = (pts: Vec2[]): Shape => ({ t: 'poly', pts, w: 0.1, fill: false })
  const dp = of([poly(box(0, 0, 20, 20)), poly(box(0, 0, 20, 20).reverse()), poly([P(5, 5), P(9, 5), P(9, 9), P(5, 9)]), poly([P(9, 5), P(9, 9), P(5, 9), P(5, 5)])])
  ok(dp.outline.length === 2 && near(total(dp.outline), 400 - 16), 'geschlossene Vielecke doppelt, anderer Anfang und Umlaufsinn')
  ok(of([poly(box(0, 0, 20, 20)), poly([]), poly([P(1, 1), P(2, 2)])]).outline.length === 1, 'leere und entartete Vielecke zählen nicht')
  // zweite Platine daneben, Insel im Ausschnitt
  const two = of([...rect(0, 0, 40, 30), ...rect(50, 0, 70, 20), ...rect(10, 10, 30, 25), ...rect(15, 15, 20, 20)])
  ok(two.outline.length === 2 && two.other === 2, 'zweite Platine im Blatt und Insel im Ausschnitt gehören nicht dazu')
  // Ausschnitte, die sich überdecken, und einer über die Kante hinaus: so wird gefräst
  const cross = of([...rect(0, 0, 40, 30), ...rect(10, 10, 30, 14), ...rect(18, 6, 22, 20)])
  ok(near(total(cross.outline), 1200 - 80 - 56 + 16, 0.01) && cross.outline.length === 2, `zwei Ausschnitte über Kreuz: eine gemeinsame Öffnung (${total(cross.outline).toFixed(1)} mm²)`)
  const notch = of([...rect(0, 0, 40, 30), ...rect(35, 10, 45, 15)]), most = of([...rect(0, 0, 40, 30), ...rect(38, 10, 48, 15)])
  ok(notch.outline.length === 1 && near(total(notch.outline), 1200 - 25, 0.01) && !notch.outline[0].some(p => p.x > 40.001), 'Ausschnitt über die Kante hinaus: Kerbe im Umriss')
  ok(most.outline.length === 1 && near(total(most.outline), 1200 - 10, 0.01) && !most.other, 'auch wenn er überwiegend neben der Platine liegt')
  ok(!of([]).outline.length && !of([line(P(0, 0), P(5, 5))]).outline.length, 'nichts oder nur ein offener Strich: kein Umriss')
  // kleine Lücken schließen sich, offene Züge bleiben übrig und lassen sich melden
  const gap = [line(P(0, 0), P(20, 0)), line(P(20.01, 0), P(20, 10)), line(P(20, 10), P(0, 10)), line(P(0, 10), P(0, 0.1))], rest: Vec2[][] = []
  ok(near(total(boardOutline(chainLoops([...gap, line(P(5, 5), P(12, 5))], 0.02, rest)).outline), 200, 1) && rest.length === 1 && near(rest[0][0].y, 5), 'kleine Lücken werden geschlossen, ein loser Strich steht im Rest')
  const loose = [line(P(0.1, 0), P(20, 0)), line(P(20, 0.1), P(20, 10)), line(P(19.9, 10), P(0, 10)), line(P(0, 9.9), P(0, 0))]
  ok(near(total(of(loose).outline), 200, 1e-6) && of(loose).outline[0].length === 4, 'an jeder Ecke 0,1 mm Lücke: die Kanten laufen bis zu ihrem Schnittpunkt')
  const over = [line(P(-0.01, 0), P(20.015, 0)), line(P(20, -0.012), P(20, 10.01)), line(P(20.01, 10), P(-0.01, 10)), line(P(0, 10.015), P(0, -0.01))]
  ok(near(total(of(over).outline), 200, 1e-6) && of(over).outline[0].length === 4, 'Striche stehen an den Ecken etwas über: vier saubere Ecken')
  ok(!of([...rect(0, 0, 20, 10).slice(0, 3), line(P(0, 10), P(0, 1))]).outline.length, '1 mm Lücke: kein Umriss (nichts wird erfunden)')
  // winzige Stücke, kürzer als die Fangweite: Kontur aus einer CAD-Kurve
  const fine = circlePoints(P(10, 10), 4, 3600), tiny = of(fine.map((p, i) => line(p, fine[(i + 1) % fine.length])))
  ok(tiny.outline.length === 1 && near(total(tiny.outline), Math.PI * 16, 0.01), 'Kreis aus 3600 Strichen von 7 µm')
  // Linien, die an Ecken des Umrisses anschließen: Ritzlinie quer über den Nutzen, Hilfslinie nach außen, Öffnung, die den Rand berührt
  const panel = [line(P(0, 0), P(20, 0)), line(P(20, 0), P(40, 0)), line(P(40, 0), P(40, 30)), line(P(40, 30), P(20, 30)), line(P(20, 30), P(0, 30)), line(P(0, 30), P(0, 0))]
  for (const [name, extra] of [['Ritzlinie in der Mitte', [line(P(20, 0), P(20, 30))]], ['Hilfslinie nach außen', [line(P(40, 0), P(50, -5)), line(P(50, -5), P(60, -5))]]] as [string, Shape[]][])
    for (const s of [[...panel, ...extra], [...extra, ...panel], [...extra, ...panel].reverse()]) { const o = of(s); if (o.outline.length !== 1 || !near(total(o.outline), 1200)) ok(false, `${name}: Umriss ${total(o.outline).toFixed(1)} mm²`) }
  ok(near(total(of([line(P(20, 0), P(20, 30)), ...panel]).outline), 1200), 'Linien an den Ecken des Umrisses stören ihn nicht, gleich in welcher Reihenfolge')
  // L-Form, in der eine Linie die einspringende Kante gerade fortsetzt; zwei Rahmen mit Steg dazwischen – in jeder Reihenfolge
  const ell = [P(0, 0), P(20, 0), P(20, 10), P(10, 10), P(10, 30), P(0, 30)].map((p, i, l) => line(p, l[(i + 1) % l.length])), net = [...ell, line(P(10, 10), P(0, 10)), line(P(10, 10), P(10, 0))]
  const bell = [...rect(0, 0, 10, 10), line(P(10, 0), P(20, 0)), ...rect(20, 0, 28, 8)], mix = random(11)
  let bad = 0
  for (let k = 0; k < 40; k++) {
    const shuffle = (s: Shape[]) => s.map(x => [mix(), mix() < 0.5 ? back(x) : x] as const).sort((p, q) => p[0] - q[0]).map(x => x[1])
    if (!near(total(of(shuffle(net)).outline), 400, 1e-6)) bad++
    const w = of(shuffle(bell)); if (!near(total(w.outline), 100, 1e-6) || w.other !== 1) bad++
  }
  ok(!bad, 'verzweigte Zeichnungen: immer der äußere Rand, 80 zufällige Reihenfolgen')
  const touch = of([...panel, line(P(20, 0), P(24, 5)), line(P(24, 5), P(16, 5)), line(P(16, 5), P(20, 0))])
  ok(near(total(touch.outline), 1200 - 20, 0.01), 'Dreieck, das den Rand an einer Ecke berührt, wird ausgeschnitten')
}

console.log('Zeichnungen als Flächen')
{
  const sum = (s: Shape, minW?: number) => shapeAreas(s, minW).reduce((n, l) => n + area(l), 0)
  ok(near(sum({ t: 'line', a: P(0, 0), b: P(10, 0), w: 0.5 }), 5 + Math.PI * 0.0625, 0.002) && near(sum({ t: 'line', a: P(0, 0), b: P(10, 0), w: 0 }), 1 + Math.PI * 0.0025, 0.002), 'Strich mit runden Enden; ohne Breite 0,1 mm')
  ok(near(sum({ t: 'circle', c: P(0, 0), r: 3, w: 0.4, fill: false }), Math.PI * (3.2 ** 2 - 2.8 ** 2), 0.02) && near(sum({ t: 'circle', c: P(0, 0), r: 3, w: 0.4, fill: true }), Math.PI * 3.2 ** 2, 0.02), 'Kreisring und gefüllter Kreis mit Strichbreite')
  ok(near(sum({ t: 'poly', pts: box(0, 0, 10, 10), w: 0.2, fill: true }), 100 + 40 * 0.1 + Math.PI * 0.01, 0.01) && near(sum({ t: 'poly', pts: box(0, 0, 10, 10), w: 0.2, fill: false }), 10.2 ** 2 - (4 - Math.PI) * 0.01 - 9.8 ** 2, 0.01), 'gefülltes und offenes Vieleck mit Strichbreite')
  const a = shapeAreas({ t: 'arc', a: P(10, 0), m: P(0, 10), b: P(-10, 0), w: 0.4 })
  ok(near(a.reduce((n, l) => n + area(l), 0), Math.PI * 10 * 0.4 + Math.PI * 0.04, 0.02), 'Bogen mit Strichbreite')
  ok(near(rotate(P(1, 0), 90).y, -1), 'Drehsinn: 90° dreht nach rechts zeigendes nach oben')
}

console.log('Umriss aus sehr kurzen Kanten')
{
  // Kreis aus 1,5 µm langen Kanten: Nachbarn sind keine Kopien voneinander; mit gap = 0 wird nichts geschlossen, was offen ist
  const n = 2000, r = 0.0015 * n / (2 * Math.PI), pts = Array.from({ length: n }, (_, i) => ({ x: 10 + r * Math.cos(2 * Math.PI * i / n), y: 10 + r * Math.sin(2 * Math.PI * i / n) })), line = (a: Vec2, b: Vec2): Shape => ({ t: 'line', a, b, w: 0 })
  const lines = pts.map((p, i) => line(p, pts[(i + 1) % n])), rest: Vec2[][] = [], l = chainLoops([...lines, ...lines.slice(0, 50)], 0.0005, rest, 0)
  ok(l.length === 1 && !rest.length && Math.abs(Math.abs(polyArea(l[0])) - Math.PI * r * r) < 0.002, `geschlossen, auch mit doppelten Kanten (${l.length} Kontur, ${rest.length} offen)`)
  const open: Vec2[][] = [], q = [line({ x: 0, y: 0 }, { x: 10, y: 0 }), line({ x: 10, y: 0 }, { x: 10, y: 10 }), line({ x: 10, y: 10 }, { x: 0, y: 0.05 })]
  ok(chainLoops(q).length === 1 && chainLoops(q, 0.002, open, 0).length === 0 && open.length === 1, 'Lücke von 0,05 mm: beim Import geschlossen, bei der Prüfung nicht')
}

console.log(failed ? `\n${failed} Prüfung(en) fehlgeschlagen` : '\nGeometrie: alles in Ordnung')
process.exit(failed ? 1 : 0)
