// Kupferflächen neu füllen und mit der Originalfüllung vergleichen:  npx tsx tests/pour.ts <Platinen ...>
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename } from 'node:path'
import { importBoard } from '../src/core/importBoard'
import { checkLayout } from '../src/core/edit/copper'
import { compareFills, refillZones } from '../src/core/edit/pour'
import { runDrc } from '../src/core/drc'
import { emptyBoard } from '../src/core/schematic/toBoard'
import { distToLoop, pointInPoly, polyArea } from '../src/core/geom'
import { CL } from '../src/core/clip'
import type { Board, Footprint, Pad, Pour, Vec2, Zone } from '../src/core/model'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }

// ---------- eigene Platine 40 × 30 mm ----------
const box = (x0: number, y0: number, x1: number, y1: number): Vec2[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]
const pad = (num: string, x: number, y: number, net: number, more: Partial<Pad> = {}): Pad => ({ num, type: 'smd', shape: 'rect', at: { x, y }, local: { x: 0, y: 0 }, rot: 0, rratio: 0, size: { x: 1, y: 1 }, layers: ['F.Cu'], net, ...more })
const fp = (ref: string, pads: Pad[]): Footprint => ({ ref, value: '', lib: 'T:P', at: pads[0].at, rot: 0, side: 'top', pads, graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: false })
const pour = (net: number, more: Partial<Pour> = {}): Pour => ({ layer: 'F.Cu', net, outline: box(0, 0, 40, 30), clearance: 0.2, edgeClearance: 0.3, minWidth: 0.2, connect: 'relief', thermalGap: 0.25, spokeWidth: 0.4, removeIslands: true, priority: 0, ...more })
const base = (more: Partial<Board>): Board => ({ ...emptyBoard('Fläche'), outline: [box(0, 0, 40, 30)], bbox: { minX: 0, minY: 0, maxX: 40, maxY: 30 }, nets: ['', 'GND', 'A', 'B'], ...more })
/** kleinster Abstand der Füllung zu einem Punkt (0 = Punkt liegt im Kupfer) */
const gap = (b: Board, p: Vec2, net = 1) => Math.min(...b.zones.filter(z => z.net === net).flatMap(z => z.polys.map((q, i) => {
  const holes = z.holes?.[i] ?? []
  return pointInPoly(p.x, p.y, q) && !holes.some(h => pointInPoly(p.x, p.y, h)) ? 0 : Math.min(...[q, ...holes].map(l => distToLoop(p, l)))
})))
const inCu = (b: Board, p: Vec2, net = 1) => gap(b, p, net) === 0

console.log('Trennstrecke über alle Lagen')
{
  // Relaiskontakt als Fläche oben, Masse unten: Die Masse weicht auch der Fläche der anderen Lage aus, ohne die Klasse nicht
  const own = fp('U1', [pad('1', 5, 5, 1, { type: 'thru', drill: { d: 0.8 }, layers: ['F.Cu', 'B.Cu'] })]), k = fp('K1', [pad('1', 25, 15, 2)]), rules = runDrc(base({})).rules
  const make = (allLayers: boolean) => refillZones(base({ footprints: [own, k], pours: [pour(1, { layer: 'B.Cu', priority: 0 }), pour(2, { outline: box(20, 10, 30, 20), priority: 6 })], rules: { ...rules, classes: [...(rules.classes ?? []), { name: 'Kontakt', nets: ['A'], clearance: 1.5, allLayers }] } as Board['rules'] })).board
  const far = make(true), near = make(false)
  ok(gap(far, { x: 20, y: 15 }) >= 1.49 && !runDrc(far).violations.some(v => /Trennstrecke/.test(v.text)), `Masse unten hält ${gap(far, { x: 20, y: 15 }).toFixed(2)} mm zur Kontaktfläche oben`)
  ok(gap(near, { x: 20, y: 15 }) === 0, 'ohne Trennstrecke liegt die Masse durchgehend darunter')
}
console.log('Füllen: Abstände und Stege')
{
  const gnd = pad('1', 10, 15, 1), own = fp('U1', [gnd])
  const npth = fp('H1', [pad('', 25, 15, 0, { type: 'np_thru', shape: 'circle', size: { x: 3, y: 3 }, drill: { d: 3 }, layers: [] })])
  const tight = refillZones(base({ footprints: [own, npth], pours: [pour(1, { clearance: 0.1 })], rules: { ...runDrc(base({})).rules, clearance: 0.1 } })).board
  ok(gap(tight, { x: 25, y: 15 }) >= 1.699 && gap(tight, { x: 25, y: 15 }) < 1.72 && !runDrc(tight).violations.some(v => v.kind === 'holeCu'), `Bohrung ohne Kupfer: Fläche hält ${(gap(tight, { x: 25, y: 15 }) - 1.5).toFixed(3)} mm (Fertiger verlangt 0,2 mm, eingestellt waren 0,1)`)
  const slot = fp('H2', [pad('', 25, 15, 0, { type: 'np_thru', shape: 'oval', size: { x: 1, y: 5 }, drill: { d: 1, w: 5 }, layers: [] })])
  const sl = refillZones(base({ footprints: [own, slot], pours: [pour(1)] })).board
  ok(inCu(sl, { x: 26, y: 15 }) && !inCu(sl, { x: 25, y: 17.4 }), 'Langloch: ausgespart wird das Langloch, nicht ein Kreis darum')
  // Steg schmaler eingestellt als die Mindestbreite der Fläche: das Pad bleibt trotzdem angebunden
  const thin = refillZones(base({ footprints: [own, fp('U2', [pad('1', 30, 8, 1)])], pours: [pour(1, { minWidth: 0.3, spokeWidth: 0.2 })] })).board
  ok(checkLayout(thin).airwires.length === 0 && inCu(thin, { x: 10.6, y: 15 }), 'Steg schmaler als die Mindestbreite: Pad bleibt verbunden')
  ok(!inCu(thin, { x: 10.62, y: 15.4 }), 'neben den Stegen bleibt die Wärmefalle frei')
}
{
  // Abstand innerhalb einer Klasse: größer als nach außen (Netzspannung L gegen N) und kleiner (Bus)
  const near = (inner: number) => {
    const b = base({ footprints: [fp('U1', [pad('1', 10, 15, 1)]), fp('U2', [pad('1', 25, 15, 2)]), fp('U3', [pad('1', 25, 5, 3)])], pours: [pour(1)] })
    const r = refillZones({ ...b, rules: { ...runDrc(b).rules, clearance: 0.2, classes: [{ name: 'Netz', nets: ['GND', 'A'], clearance: 1, inner }] } }).board
    return { a: gap(r, { x: 25, y: 15 }) - 0.5, other: gap(r, { x: 25, y: 5 }) - 0.5, bad: runDrc(r).violations.filter(v => v.kind === 'clearance').length }
  }
  const wide = near(3), tight = near(0.4)
  ok(Math.abs(wide.a - 3) < 0.02 && Math.abs(wide.other - 1) < 0.02 && !wide.bad, `Klasse mit 3 mm untereinander: Fläche hält ${wide.a.toFixed(2)} mm zum Klassennachbarn, ${wide.other.toFixed(2)} mm nach außen`)
  ok(Math.abs(tight.a - 0.4) < 0.02 && !tight.bad, `Klasse mit 0,4 mm untereinander: Fläche hält ${tight.a.toFixed(2)} mm`)
}
console.log('Füllen: Flächen in Flächen')
{
  // feste Kupferform von A als Ring; in ihrem Loch liegt ein GND-Pad: Die GND-Fläche füllt auch das Loch
  const ring: Zone = { layer: 'F.Cu', net: 2, polys: [box(10, 8, 30, 22)], holes: [[box(14, 12, 26, 18)]], filled: true }
  const b = refillZones(base({ footprints: [fp('U1', [pad('1', 20, 15, 1)]), fp('U2', [pad('1', 5, 5, 1)]), fp('U3', [pad('1', 12, 10, 2)])], zones: [ring], pours: [pour(1)] })).board
  ok(inCu(b, { x: 16, y: 15 }) && !inCu(b, { x: 12, y: 15 }), 'Loch einer festen Fläche wird gefüllt, ihr Kupfer bleibt frei')
  ok(runDrc(b).violations.filter(v => v.kind === 'short' || v.kind === 'clearance').length === 0, 'Regelprüfung ohne Abstandsfehler')
  // zwei Flächen übereinander: verschiedene Netze = Kurzschluss, gleiches Netz = verbunden, eine ganz in der anderen
  const two = (n1: number, n2: number, inner = box(12, 10, 28, 20)): Board => base({ footprints: [fp('U1', [pad('1', 5, 5, n1)]), fp('U2', [pad('1', 20, 15, n2)])], zones: [{ layer: 'F.Cu', net: n1, polys: [box(2, 2, 38, 28)], filled: true }, { layer: 'F.Cu', net: n2, polys: [inner], filled: true }] })
  const shorts = (b: Board) => runDrc(b).violations.filter(v => v.kind === 'short').length
  ok(shorts(two(1, 2)) > 0, 'Fläche ganz in einer Fläche eines anderen Netzes: Kurzschluss')
  ok(shorts(two(1, 2, box(30, 20, 39, 29))) > 0, 'Flächen verschiedener Netze überlappen am Rand: Kurzschluss')
  ok(shorts(two(1, 1)) === 0 && checkLayout(two(1, 1)).airwires.length === 0, 'gleiches Netz: verbunden, keine Luftlinie')
}


console.log('Eigene Vorgaben je Pad und kleinste Insel')
{
  const at = { x: 10, y: 15 }, one = (join?: Pad['join'], more: Partial<Pour> = {}) => refillZones(base({ footprints: [fp('U1', [pad('1', at.x, at.y, 1, join ? { join } : {})])], pours: [pour(1, more)] })).board
  /** Breite des Kupfers auf einer waagerechten Linie im Abstand d unter der Padkante */
  const web = (b: Board, d: number) => { let n = 0; for (let x = at.x - 0.6; x < at.x + 0.6; x += 0.005) if (inCu(b, { x, y: at.y + 0.5 + d })) n++; return n * 0.005 }
  const std = one(), own = one({ how: 'relief', gap: 0.6, width: 0.7 }), solid = one({ how: 'solid' }), none = one({ how: 'none' }, { removeIslands: false }), viceversa = one({ how: 'relief' }, { connect: 'solid' })
  ok(Math.abs(web(std, 0.12) - 0.4) < 0.02 && Math.abs(web(own, 0.3) - 0.7) < 0.02 && !inCu(own, { x: at.x + 0.9, y: at.y + 0.9 }) && inCu(std, { x: at.x + 0.9, y: at.y + 0.9 }), `Wärmefalle mit eigenem Spalt und eigener Stegbreite (${web(own, 0.3).toFixed(2)} mm)`)
  ok(web(solid, 0.12) > 1.19 && web(none, 0.12) === 0 && Math.abs(gap(none, at) - 0.7) < 0.01 && !one({ how: 'none' }).zones.length, 'voll angebunden bzw. gar nicht, mit Abstand der Fläche; ohne jede Anbindung ist sie eine Insel')
  ok(Math.abs(web(viceversa, 0.12) - 0.4) < 0.02, 'das Pad geht der Fläche vor')
  // zwei Inseln, von Bahnen eines fremden Netzes umschlossen: innen rund 4,4 × 4,4 mm und 1,4 × 1,4 mm
  const ring = (x: number, y: number, s: number) => [[0, 0, s, 0], [s, 0, s, s], [s, s, 0, s], [0, s, 0, 0]].map(([a, b, c, d]) => ({ layer: 'F.Cu', a: { x: x + a, y: y + b }, b: { x: x + c, y: y + d }, w: 0.2, net: 2 }))
  const isl = (more: Partial<Pour>) => { const b = refillZones(base({ footprints: [fp('U1', [pad('1', 5, 5, 1)])], tracks: [...ring(20, 10, 5), ...ring(30, 10, 2)], pours: [pour(1, more)] })).board; return [inCu(b, { x: 22.5, y: 12.5 }), inCu(b, { x: 31, y: 11 }), inCu(b, { x: 15, y: 20 })].map(Number).join('') }
  ok(isl({ removeIslands: false }) === '111' && isl({ removeIslands: true }) === '001' && isl({ removeIslands: true, islandMin: 5 }) === '101' && isl({ removeIslands: true, islandMin: 1 }) === '111', 'Inseln: alle behalten, alle entfernen oder erst unter einer Fläche entfernen')
}
console.log('Viele Hindernisse')
{
  // 1156 fremde Vias, teils ineinander: Sie werden feldweise vorab vereinigt. Die Restfläche ist nachrechenbar.
  const vias = Array.from({ length: 34 * 34 }, (_, i) => ({ at: { x: 2 + (i % 34) * 1.05, y: 2 + Math.floor(i / 34) * 0.77 }, d: 0.6, drill: 0.3, net: 2 }))
  const b = refillZones(base({ vias, pours: [pour(1, { minWidth: 0, removeIslands: false })] })).board, r = 0.5, cu = b.zones.reduce((s, z) => s + z.polys.reduce((t, p, i) => t + Math.abs(polyArea(p)) - (z.holes?.[i] ?? []).reduce((u, h) => u + Math.abs(polyArea(h)), 0), 0), 0)
  // Kreise mit 0,5 mm Halbmesser im Raster 1,05 × 0,77 mm überdecken sich nur senkrecht: Linse zweier Kreise abziehen
  const lens = 2 * r * r * Math.acos(0.77 / (2 * r)) - 0.77 / 2 * Math.sqrt(4 * r * r - 0.77 * 0.77), want = 39.4 * 29.4 - 34 * 34 * Math.PI * r * r + 34 * 33 * lens
  ok(Math.abs(cu - want) < 0.004 * 34 * 34 * 2 * Math.PI * r, `Fläche um 1156 Vias: ${cu.toFixed(1)} mm² (gerechnet ${want.toFixed(1)} mm²)`)
  ok(vias.every(v => gap(b, v.at) > 0.3 + 0.2 - 0.004), 'jedes Via hat seinen Abstand')
  // eine vorrangige Fläche desselben Netzes mit Loch: Das Loch füllt die zweite Fläche, auch zwischen vielen Hindernissen
  const hole = box(20, 10, 26, 16), frame = { layer: 'F.Cu', net: 1, polys: [box(15, 5, 31, 21)], holes: [[hole]], filled: true }
  const free = { x: 22.475, y: 12.785 }, some = vias.filter(v => Math.hypot(v.at.x - free.x, v.at.y - free.y) > 2)
  const c = refillZones(base({ vias: some, zones: [frame], pours: [pour(1, { priority: 0, removeIslands: false })] })).board, d = refillZones(base({ vias: some, zones: [{ ...frame, net: 3 }], pours: [pour(1, { removeIslands: false })] })).board
  const own = c.zones.filter(z => z.pour !== undefined)
  ok(own.some(z => z.polys.some((p, i) => pointInPoly(free.x, free.y, p) && !(z.holes?.[i] ?? []).some(h => pointInPoly(free.x, free.y, h)))), 'das Loch einer anderen Fläche bleibt frei und wird gefüllt')
  ok(gap(d, { x: 31, y: 7 }) > 0.196 && d.zones.some(z => z.pour !== undefined && z.polys.some(p => pointInPoly(free.x, free.y, p))), 'ebenso bei einer Fläche eines anderen Netzes, mit Abstand zu ihrem Rand')
}
{
  // Die schnelleren Listen in clip.ts dürfen kein Ergebnis ändern: gegen eine unveränderte Kopie der Bibliothek
  const req = createRequire(import.meta.url), path = req.resolve('clipper-lib'), old = req.cache[path]; delete req.cache[path]
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const plain = req('clipper-lib') as any; if (old) req.cache[path] = old
  let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647
  const star = (n: number, cx: number, cy: number, r: number) => Array.from({ length: n }, (_, i) => { const a = 2 * Math.PI * i / n, q = r * (0.4 + 0.6 * rnd()); return { X: Math.round(cx + q * Math.cos(a)), Y: Math.round(cy + q * Math.sin(a)) } })
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const run = (L: any, a: unknown[], b: unknown[], op: number) => { const c = new L.Clipper(), out = new L.Paths(), more = new L.Paths(); c.AddPaths(a, 0, true); c.AddPaths(b, 1, true); c.Execute(op, out, 1, 1); c.AddPath(star(9, 500, 500, 400), 0, true); return [out, more, c.Execute(op, more, 1, 1)] }
  let same = 0
  for (let i = 0; i < 60; i++) {
    const a = Array.from({ length: 1 + i % 7 }, () => star(3 + Math.floor(rnd() * 60), rnd() * 1000, rnd() * 1000, 50 + rnd() * 600)), b = Array.from({ length: i % 5 }, () => star(4 + Math.floor(rnd() * 40), rnd() * 1000, rnd() * 1000, 50 + rnd() * 400)), s0 = seed
    const x = JSON.stringify(run(CL, a, b, i % 4)); seed = s0; const y = JSON.stringify(run(plain, a, b, i % 4)); if (x === y) same++
  }
  ok(plain !== CL && !plain.Clipper.prototype.sortedMinima && CL.Clipper.prototype.sortedMinima && same === 60, `Verschneiden Punkt für Punkt wie die Bibliothek: ${same} von 60`)
  // 40 000 Zacken untereinander, von unten nach oben eingefügt: Dafür lief die Bibliothek jedes Mal die ganze Liste ab
  const c = new CL.Clipper(), out = new CL.Paths(), t0 = Date.now()
  c.AddPaths(Array.from({ length: 40000 }, (_, i) => [{ X: 0, Y: -i * 20 }, { X: 1000, Y: -i * 20 }, { X: 500, Y: -i * 20 - 12 }]), 0, true); c.Execute(1, out, 1, 1)
  ok(out.length === 40000 && Date.now() - t0 < 3000, `40 000 Zacken: ${Date.now() - t0} ms`)
}

for (const file of process.argv.slice(2)) {
  const b = importBoard(basename(file), new Uint8Array(readFileSync(file)))
  console.log(basename(file))
  for (const p of b.pours ?? []) console.log(`  Fläche ${b.nets[p.net]} auf ${p.layer}: ${p.outline.length} Ecken, Abstand ${p.clearance.toFixed(3)}, Kante ${p.edgeClearance.toFixed(3)}, Steg min ${p.minWidth.toFixed(3)}, Anschluss ${p.connect} (Spalt ${p.thermalGap.toFixed(3)}, Steg ${p.spokeWidth.toFixed(3)}), Sonderabstände: ${Object.entries(p.netClearance ?? {}).map(([n, c]) => b.nets[+n] + '=' + c.toFixed(2)).join(', ') || 'keine'}`)
  const r = refillZones(b)
  console.log(`  ${r.pours} Flächen gefüllt in ${r.ms} ms, ${r.islandsRemoved} Inseln entfernt, ${r.board.zones.reduce((n, z) => n + z.polys.reduce((m, p) => m + p.length, 0) + (z.holes ?? []).flat().reduce((m, p) => m + p.length, 0), 0)} Eckpunkte`)
  for (const c of compareFills(b, r.board)) console.log(`  ${c.layer}: Original ${c.before.toFixed(1)} mm², neu ${c.after.toFixed(1)} mm², gemeinsam ${c.common.toFixed(1)} mm²  → ${(100 * c.common / Math.max(c.before, c.after)).toFixed(2)} % deckungsgleich; nur im Original ${(c.before - c.common).toFixed(1)}, nur neu ${(c.after - c.common).toFixed(1)} mm²`)
  const c0 = checkLayout(b), c1 = checkLayout(r.board)
  console.log(`  Prüfung vorher: ${c0.airwires.length} offen, ${c0.clashes.filter(c => c.short).length} Kurzschluss, ${c0.clashes.length} eng | nachher: ${c1.airwires.length} offen, ${c1.clashes.filter(c => c.short).length} Kurzschluss, ${c1.clashes.length} eng`)
  for (const s of c1.clashes.slice(0, 5)) console.log(`    ${s.gap.toFixed(3)} ${s.layer} ${s.what}`)
  for (const a of c1.airwires.slice(0, 5)) console.log(`    offen ${b.nets[a.net]} (${a.a.x.toFixed(1)},${a.a.y.toFixed(1)}) → (${a.b.x.toFixed(1)},${a.b.y.toFixed(1)})`)
  // Regelabstand der Flächen einhalten? Nur Funde, an denen eine Kupferfläche beteiligt ist; je Netz gilt dessen Sonderabstand
  const minClr = Math.min(...(b.pours ?? []).map(p => p.clearance))
  const tight = (bd: typeof b) => checkLayout(bd, minClr - 0.004).clashes.filter(c => /Kupferfläche/.test(c.what))
  console.log(`  Abstand Fläche ↔ fremdes Kupfer unter ${(minClr - 0.004).toFixed(3)} mm: Original ${tight(b).length}, neu ${tight(r.board).length}`)
  for (const s of tight(r.board).slice(0, 4)) console.log(`    ${s.gap.toFixed(3)} ${s.layer} ${s.what}`)
  for (const p of b.pours ?? []) for (const [n, c] of Object.entries(p.netClearance ?? {})) {
    const near = (bd: typeof b) => checkLayout(bd, c - 0.01).clashes.filter(k => /Kupferfläche/.test(k.what) && k.nets.includes(+n) && k.nets.includes(p.net)).map(k => k.gap)
    const o = near(b), nw = near(r.board)
    console.log(`  Sonderabstand ${b.nets[+n]} (${c.toFixed(2)} mm): kleinster Abstand Original ${o.length ? Math.min(...o).toFixed(2) : '≥ Regel'}, neu ${nw.length ? Math.min(...nw).toFixed(2) : '≥ Regel'}`)
  }
}

console.log(failed ? `\n${failed} Fehler` : '\nFlächen: alles in Ordnung')
if (failed) process.exit(1)
