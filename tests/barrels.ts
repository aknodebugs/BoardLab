// Vias und Durchsteckpads ohne Restring auf unbenutzten Innenlagen (Via.bare, Pad.bare): entfernen, wieder einsetzen und
// überall richtig rechnen:  npx tsx tests/barrels.ts
import { restoreRings, trimRings, viaRing } from '../src/core/edit/barrels'
import { exportGerbers, fabOptionsFor } from '../src/core/export/gerber'
import { renderGerber } from '../src/core/export/gerberRead'
import { verifyFab } from '../src/core/export/verify'
import { analyzeCopper, checkLayout } from '../src/core/edit/copper'
import { refillZones } from '../src/core/edit/pour'
import { setLayerCount, stackNames } from '../src/core/edit/layers'
import { flipFootprint } from '../src/core/edit/edit'
import { loadProject, saveProject } from '../src/core/edit/project'
import { Raster, rasterCopper } from '../src/core/raster'
import { runDrc } from '../src/core/drc'
import { defaultRules } from '../src/core/rules'
import { emptyBoard } from '../src/core/schematic/toBoard'
import { distToLoop, pointInPoly } from '../src/core/geom'
import type { Board, Footprint, Pad, Pour, Track, Vec2, Via, Zone } from '../src/core/model'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FEHLER '} ${m}`); if (!c) failed++ }
const near = (a: number | undefined, b: number, tol = 0.01) => a !== undefined && Math.abs(a - b) <= tol
const P = (x: number, y: number): Vec2 => ({ x, y })
const box = (x0: number, y0: number, x1: number, y1: number): Vec2[] => [P(x0, y0), P(x1, y0), P(x1, y1), P(x0, y1)]
const CU = stackNames(4), INNER = ['In1.Cu', 'In2.Cu']
const via = (x: number, y: number, net: number, bare?: string[]): Via => ({ at: P(x, y), d: 0.6, drill: 0.3, net, ...(bare ? { bare } : {}) })
const tr = (layer: string, net: number, x0: number, y0: number, x1: number, y1: number, w = 0.2): Track => ({ layer, a: P(x0, y0), b: P(x1, y1), w, net })
const thru = (num: string, x: number, y: number, net: number, more: Partial<Pad> = {}): Pad => ({ num, type: 'thru', shape: 'circle', at: P(x, y), local: P(0, 0), rot: 0, rratio: 0, size: P(1.6, 1.6), drill: { d: 0.8 }, layers: [...CU, 'F.Mask', 'B.Mask'], net, ...more })
/** Durchsteckpad ohne Ring auf den Innenlagen */
const bald = (num: string, x: number, y: number, net: number): Pad => thru(num, x, y, net, { layers: ['F.Cu', 'B.Cu', 'F.Mask', 'B.Mask'], bare: INNER })
const fp = (ref: string, pads: Pad[]): Footprint => ({ ref, value: '', lib: 'T:P', at: pads[0].at, rot: 0, side: 'top', pads, graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: true })
const zone = (layer: string, net: number, poly: Vec2[], holes: Vec2[][] = []): Zone => ({ layer, net, polys: [poly], holes: [holes], filled: true })
const pour = (layer: string, net: number, more: Partial<Pour> = {}): Pour => ({ layer, net, outline: box(0, 0, 40, 30), clearance: 0.2, edgeClearance: 0.3, minWidth: 0.2, connect: 'relief', thermalGap: 0.25, spokeWidth: 0.4, removeIslands: false, priority: 0, ...more })
const base = (more: Partial<Board> = {}): Board => { const b: Board = { ...emptyBoard('Ringe', 40, 30), copperLayers: CU, copperThickness: Object.fromEntries(CU.map(l => [l, 0.035])), nets: ['', 'GND', 'A', 'B'], ...more }; return { ...b, rules: defaultRules(b) } }
const all = { via: () => INNER, pad: () => INNER }
/** Kupfer an einem Punkt der Lage, aus der geschriebenen Gerber-Datei gelesen */
const cu = (b: Board, layer: string) => { const f = exportGerbers(b, { ...fabOptionsFor(b), gerberOnly: true })[CU.indexOf(layer)], r = new Raster(1600, 1200, 0, 0, 40); renderGerber(f.content, r); return (x: number, y: number) => !!r.data[Math.floor(y * 40) * 1600 + Math.floor(x * 40)] }

console.log('Ringe weglassen')
{
  const b = trimRings(base({
    vias: [via(5, 5, 2), via(10, 5, 2), via(15, 5, 1), via(20, 5, 0), via(25, 5, 2)],
    tracks: [tr('In1.Cu', 2, 10, 5, 10, 10), tr('In2.Cu', 2, 25.35, 3, 25.35, 8)], zones: [zone('In1.Cu', 1, box(12, 2, 18, 8))],
    footprints: [fp('J1', [thru('1', 5, 15, 2), thru('2', 10, 15, 2), thru('3', 15, 15, 3)]), fp('H1', [thru('', 30, 15, 0, { type: 'np_thru', size: P(3, 3), drill: { d: 3 } })])]
  }), all)
  ok(b.vias.map(v => (v.bare ?? []).join('+')).join(' ') === 'In1.Cu+In2.Cu In2.Cu In2.Cu In1.Cu+In2.Cu In1.Cu', 'Via: Ring bleibt, wo eine Bahn, Fläche oder nahe Bahn des eigenen Netzes den Ring berührt')
  const [p1, , ] = b.footprints[0].pads
  ok(p1.bare?.join() === INNER.join() && p1.layers.join() === 'F.Cu,B.Cu,F.Mask,B.Mask' && b.footprints[1].pads[0].bare === undefined, 'Durchsteckpad: Lagen ohne Ring stehen in bare statt in layers; Loch ohne Hülse bleibt, wie es ist')
  ok(viaRing(b.vias[1], 'In1.Cu', b) && !viaRing(b.vias[1], 'In2.Cu', b) && viaRing(b.vias[1], 'F.Cu', b), 'viaRing')
  const s = trimRings(base({ vias: [{ ...via(5, 5, 2), span: ['F.Cu', 'In1.Cu'] }] }), all)
  ok(s.vias[0].bare?.join() === 'In1.Cu', 'Sackloch: nur Lagen, durch die es geht')
  const poured = trimRings(base({ vias: [via(5, 5, 1)], footprints: [fp('J1', [thru('1', 15, 15, 1), thru('2', 20, 15, 1, { join: { how: 'none' } })])], pours: [pour('In1.Cu', 1, { connect: 'none' })] }), all)
  ok(poured.vias[0].bare?.join() === 'In2.Cu' && poured.footprints[0].pads[0].bare?.length === 2, 'Fläche, die Pads nicht anbindet: Via behält seinen Ring, das Pad nicht')
}

console.log('Ringe wieder einsetzen')
{
  const plain = base({ vias: [via(5, 5, 2)] })
  ok(restoreRings(plain) === plain, 'ohne fehlende Ringe dieselbe Platine')
  const b = base({ vias: [via(5, 5, 2, INNER), via(15, 5, 2, INNER)], footprints: [fp('J1', [bald('1', 5, 15, 2), bald('2', 15, 15, 1)])] })
  ok(restoreRings(b) === b, 'nichts angeschlossen: unverändert')
  const r = restoreRings({ ...b, tracks: [tr('In1.Cu', 2, 5, 5, 5, 15)] })
  ok(r.vias[0].bare?.join() === 'In2.Cu' && r.vias[1].bare?.length === 2 && r.footprints[0].pads[0].bare?.join() === 'In2.Cu' && r.footprints[0].pads[0].layers.join() === 'F.Cu,In1.Cu,B.Cu,F.Mask,B.Mask', 'neue Bahn auf In1: dort kommt der Ring an Via und Pad zurück, Lagen bleiben geordnet')
  ok(restoreRings({ ...b, tracks: [tr('In1.Cu', 3, 5, 5, 5, 15)] }).vias[0].bare?.length === 2, 'fremde Bahn bringt keinen Ring zurück')
  const p = restoreRings({ ...b, pours: [pour('In2.Cu', 1)] })
  ok(p.footprints[0].pads[1].bare?.join() === 'In1.Cu' && p.footprints[0].pads[0].bare?.length === 2, 'Vorgabe einer eigenen Fläche zählt schon vor dem Füllen')
  // wo die Fläche nicht hinkommt, bleibt die Hülse blank: Randstreifen, Ausschnitt, Sperrbereich mit einspringender Ecke
  const at = (more: Partial<Board>, v = via(5, 5, 1, INNER), edge = 1) => restoreRings(base({ vias: [v], pours: [pour('In2.Cu', 1, { edgeClearance: edge })], ...more })).vias[0].bare?.length ?? 0
  ok(at({}, via(0.7, 5, 1, INNER)) === 2 && at({}, via(0.9, 5, 1, INNER)) === 1 && at({ outline: [box(0, 0, 40, 30), box(5.8, 2, 10, 8)] }) === 2, 'im Randstreifen neben Kante und Ausschnitt kommt kein Ring zurück')
  const slot = thru('1', 20, 15, 1, { layers: ['F.Cu', 'B.Cu'], bare: INNER, size: P(8, 2), drill: { d: 6, w: 0.8 } }), U = [P(15, 12), P(25, 12), P(25, 18), P(20.4, 18), P(20.4, 13), P(19.6, 13), P(19.6, 18), P(15, 18)]
  const ring = (poly: Vec2[]) => restoreRings(base({ footprints: [fp('J1', [slot])], pours: [pour('In2.Cu', 1)], pourCutouts: [{ layer: 'In2.Cu', poly }] })).footprints[0].pads[0].bare?.length
  ok(ring(box(15, 12, 25, 18)) === 2 && ring(U) === 1, 'Langloch: Ragt die Fläche zwischen seine Enden, bekommt es den Ring')
}

console.log('Fertigungsdaten')
{
  const b = base({ vias: [via(5, 5, 2, INNER)], footprints: [fp('J1', [bald('1', 5, 15, 2)])] }), top = cu(b, 'F.Cu'), in1 = cu(b, 'In1.Cu')
  ok(top(5.22, 5) && top(5.6, 15) && !in1(5.22, 5) && !in1(5.6, 15), 'Gerber: Ring oben, keiner auf der Innenlage')
  const c = { ...b, tracks: [tr('In1.Cu', 2, 5, 5, 5, 15)] }, on = cu(c, 'In1.Cu')
  ok(on(5.22, 5) && on(5.6, 15), 'Gerber: mit angeschlossener Bahn steht der Ring wieder in der Datei')
  const files = exportGerbers(c, fabOptionsFor(c))
  ok(verifyFab(c, files, fabOptionsFor(c)).every(f => f.ok), 'Gegenprüfung besteht')
  const r = new Raster(800, 600, 0, 0, 20); rasterCopper(b, 'In1.Cu', r)
  ok(!r.data.some(v => v), 'Lagenbild der Ansicht: Innenlage ist leer')
}

console.log('Abstände und Verbindungen')
{
  // Bahn 0,5 mm neben der Via-Mitte: zum Ring 0,1 mm, zur Hülse 0,25 mm
  const at = (x: number, bare?: string[]) => base({ vias: [via(10, 10, 2, bare)], tracks: [tr('In1.Cu', 3, 10 + x, 5, 10 + x, 15)] }), kinds = (b: Board) => runDrc(b).violations.filter(v => v.severity === 'error').map(v => v.kind).sort().join()
  ok(kinds(at(0.5)).includes('clearance') && kinds(at(0.5, INNER)) === '', 'ohne Ring darf fremdes Kupfer näher heran')
  ok(kinds(at(0.4, INNER)) === 'holeCu', `aber nicht näher an die Bohrung, als der Fertiger verlangt (${kinds(at(0.4, INNER))})`)
  ok(kinds(at(0.3, INNER)).includes('clearance') && kinds(at(0.2, INNER)).includes('short'), 'Berührung mit der Hülse ist ein Kurzschluss')
  const j = base({ vias: [via(10, 10, 2, INNER)], tracks: [tr('F.Cu', 2, 5, 10, 10, 10), tr('In2.Cu', 2, 10, 10, 20, 10)], footprints: [fp('U1', [thru('1', 5, 10, 2)]), fp('U2', [thru('1', 20, 10, 2)])] })
  ok(!checkLayout(j).airwires.length, 'Ring oben und Hülse auf der Innenlage sind ein Kupferteil')
  const own = analyzeCopper(base({ vias: [via(10, 10, 2, CU)] }), 0.2).owners
  ok(own.length === 1 && own[0].segs?.length === 1 && own[0].link === undefined, 'Via ganz ohne Ringe: nur die Hülse')
  // Fläche auf der Innenlage: Abstand zur Hülse, mindestens der des Fertigers (Via 0,2 mm, Pad 0,28 mm)
  const f = refillZones(base({ vias: [via(10, 10, 2, INNER)], footprints: [fp('J1', [bald('1', 25, 15, 2)])], pours: [pour('In1.Cu', 1, { clearance: 0.1 })] })).board
  const gap = (p: Vec2) => Math.min(...f.zones.flatMap(z => z.polys.map((q, i) => { const hs = z.holes?.[i] ?? []; return pointInPoly(p.x, p.y, q) && !hs.some(h => pointInPoly(p.x, p.y, h)) ? 0 : Math.min(...[q, ...hs].map(l => distToLoop(p, l))) })))
  ok(near(gap(P(10, 10)), 0.15 + 0.204, 0.006) && near(gap(P(25, 15)), 0.4 + 0.284, 0.006), `Fläche hält ${(gap(P(10, 10)) - 0.15).toFixed(3)} mm zur Via-Bohrung und ${(gap(P(25, 15)) - 0.4).toFixed(3)} mm zur Pad-Bohrung`)
  ok(!runDrc(f).violations.some(v => v.severity === 'error' && v.kind !== 'open'), 'und die Regelprüfung ist damit zufrieden')
}

console.log('Weitere Bearbeitung')
{
  const b = base({ vias: [via(10, 10, 2, INNER)], footprints: [fp('J1', [thru('1', 25, 15, 2, { layers: ['F.Cu', 'In1.Cu', 'B.Cu', 'F.Mask', 'B.Mask'], bare: ['In2.Cu'] })])] })
  const six = setLayerCount(b, { n: 6, planes: ['', ''] }).board, one = setLayerCount({ ...b, tracks: [tr('In1.Cu', 3, 2, 2, 8, 2)] }, { n: 2, remove: INNER }).board
  ok(six.vias[0].bare?.join() === INNER.join() && six.footprints[0].pads[0].bare?.join() === 'In2.Cu' && six.footprints[0].pads[0].layers.filter(l => l.endsWith('.Cu')).join() === 'F.Cu,In1.Cu,In3.Cu,In4.Cu,B.Cu', '4 → 6 Lagen: freie Lagen bleiben frei, neue bekommen einen Ring')
  ok(one.vias[0].bare === undefined && one.footprints[0].pads[0].bare === undefined && one.footprints[0].pads[0].layers.join() === 'F.Cu,B.Cu,F.Mask,B.Mask', '4 → 2 Lagen: keine Reste')
  const b6: Board = { ...base(), copperLayers: stackNames(6), vias: [via(10, 10, 2, ['In1.Cu', 'In3.Cu', 'In4.Cu'])], footprints: [fp('J1', [thru('1', 25, 15, 2, { layers: ['F.Cu', 'In2.Cu', 'B.Cu', 'F.Mask', 'B.Mask'], bare: ['In1.Cu', 'In3.Cu', 'In4.Cu'] })])] }
  const four = setLayerCount(b6, { n: 4, remove: ['In1.Cu', 'In2.Cu'] }).board
  ok(four.vias[0].bare?.join() === INNER.join() && four.footprints[0].pads[0].bare?.join() === INNER.join() && four.footprints[0].pads[0].layers.join() === 'F.Cu,B.Cu,F.Mask,B.Mask', '6 → 4 Lagen, In1 und In2 weg: aus In3/In4 werden In1/In2, weiter ohne Ring')
  const fl = flipFootprint(base({ footprints: [fp('J1', [thru('1', 25, 15, 2, { layers: ['F.Cu', 'F.Mask'], bare: [...INNER, 'B.Cu'] })])] }), 0).footprints[0].pads[0]
  ok(fl.layers.join() === 'B.Cu,B.Mask' && fl.bare?.join() === 'In1.Cu,In2.Cu,F.Cu', 'gewendetes Bauteil: Ring wechselt die Seite')
  const raw = JSON.parse(saveProject(b)) as { board: { footprints: { pads: Record<string, unknown>[] }[] } }
  raw.board.footprints[0].pads[0].bare = ['In2.Cu', 'F.Cu', 'Quark']
  ok(JSON.stringify(loadProject(saveProject(b)).footprints) === JSON.stringify(b.footprints) && loadProject(JSON.stringify(raw)).footprints[0].pads[0].bare?.join() === 'In2.Cu', 'Projektdatei: Rundlauf unverändert; unbekannte und doppelt genannte Lagen fallen weg')
}

console.log(failed ? `\n${failed} Prüfung(en) fehlgeschlagen` : '\nRestringe: alles in Ordnung')
process.exit(failed ? 1 : 0)
