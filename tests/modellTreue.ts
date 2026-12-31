// 3D-Modelle, die zu ihrem Bauteil passen müssen: Angaben der Projektdatei (Maße, Lage), Beine gegen Bohrungen, falsche Einheiten,
// Ersatzkörper für Schraubanschlüsse und Teile, die nur im Bestückungsdruck stehen – alles mit selbst erzeugten Platinen und Körpern.
import { drawnParts, printedOnly } from '../src/core/drawnParts'
import { freeBody, modelSpec } from '../src/core/easyeda/modell'
import { modelDoubt, modelFacts, modelJudge } from '../src/core/library/modelCheck'
import { specBox } from '../src/core/library/modelSpec'
import { planModels } from '../src/core/library/partModels'
import type { Board, Footprint, Graphic, Model3D, Pad, TextItem, Vec2 } from '../src/core/model'
import { classify } from '../src/core/packages'
import { designReview } from '../src/core/review/review'
import { applyAuto, autoKey, rejectWrong, type AutoModel } from '../src/renderer/src/modelAuto'
import { looseBodies } from '../src/renderer/src/three/bodies/loose'

let bad = 0
const ok = (c: boolean, t: string) => { console.log(`  ${c ? 'ok ' : 'FEHLER'}  ${t}`); if (!c) bad++ }
const near = (a: number, b: number, d = 0.02) => Math.abs(a - b) < d

const pad = (num: string, x: number, y: number, o: Partial<Pad> = {}): Pad => ({ num, type: 'thru', shape: 'circle', at: { x, y }, local: { x, y }, rot: 0, size: { x: 2, y: 2 }, drill: { d: 1.2 }, layers: ['F.Cu', 'B.Cu', 'F.Mask', 'B.Mask'], net: 1, ...o } as Pad)
const part = (ref: string, pads: Pad[], o: Partial<Footprint> = {}): Footprint => ({ ref, value: '', lib: 'Eigen:Teil', at: { x: 0, y: 0 }, rot: 0, side: 'top', pads, localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, ...o } as Footprint)
const plate = (footprints: Footprint[], o: Partial<Board> = {}): Board => ({
  name: 'Test', source: 'boardlab', thickness: 1.6, copperLayers: ['F.Cu', 'B.Cu'], copperThickness: { 'F.Cu': 0.035, 'B.Cu': 0.035 }, outline: [{ x: 0, y: 0 }, { x: 200, y: 0 }, { x: 200, y: 100 }, { x: 0, y: 100 }], holes: [], cutouts: [], bbox: { minX: 0, minY: 0, maxX: 200, maxY: 100 },
  graphics: [], texts: [], tracks: [], vias: [], zones: [], footprints, nets: ['', 'A', 'B'], warnings: [], ...o } as unknown as Board)
/** Quader als Punktwolke, z nach oben */
const box = (l: number, w: number, z0: number, z1: number, cx = 0, cy = 0) => Float32Array.from([0, 1, 2, 3, 4, 5, 6, 7].flatMap(i => [cx + (i & 1 ? l : -l) / 2, cy + (i & 2 ? w : -w) / 2, i & 4 ? z1 : z0]))
const model = (o: Partial<Model3D> = {}): Model3D => ({ key: 'k', name: 'teil.step', ref: '', at: { x: 0, y: 0 }, rot: 0, rx: 0, ry: 0, rz: 0, dz: 0, side: 'top', ...o })
const two = [pad('1', -2.5, 0), pad('2', 2.5, 0)], legs = [box(0.8, 0.8, -3, 0, -2.5), box(0.8, 0.8, -3, 0, 2.5)]
const why = (f: Footprint, pts: Float32Array[], m = model()) => modelDoubt(f, modelFacts(f, m, pts)!)

console.log('Angaben der Projektdatei')
{
  const s = modelSpec('abc|x', 'Klemme', '393.7008,196.8504,0,90,0,0,39.37008,0,0', { x: 0, y: 0 })!, b = specBox(s)
  ok(near(b.maxX - b.minX, 5) && near(b.maxY - b.minY, 10) && near((b.minX + b.maxX) / 2, 1) && !b.zKnown, 'Maße in mil, um 90° gedreht und versetzt; Höhe 0 heißt unbekannt')
  ok(modelSpec('a', 't', '1,2,3') === undefined && modelSpec('a', 't', '1,2,x,0,0,0,0,0,0') === undefined, 'unvollständige Angaben zählen nicht')
  const f = part('J1', two, { model3d: modelSpec('a', 'Klemme', `${10 / 0.0254},${8 / 0.0254},0,0,0,0,0,0,0`) })
  ok(why(f, [box(10, 8, 0, 8), ...legs]) === undefined, 'passendes Modell: nichts einzuwenden')
  ok(/laut Platinendatei/.test(why(f, [box(6.6, 8, 0, 8), ...legs]) ?? ''), 'Modell einer schmaleren Klemme: Maße abgelehnt')
  ok(/neben der Stelle/.test(why(f, [box(10, 8, 0, 8, 1.5), ...legs]) ?? ''), 'Modell sitzt 1,5 mm daneben: abgelehnt')
}
console.log('Modell gegen Bauform')
{
  const f = part('J1', two)
  ok(why(f, [box(10, 8, 0, 8), ...legs]) === undefined, 'zwei Beine in zwei Bohrungen')
  ok(/Beine des Modells treffen keine/.test(why(f, [box(10, 8, 0, 8), box(0.8, 0.8, -3, 0, 0, 3)]) ?? ''), 'Beine treffen die Bohrungen nicht')
  ok(why(f, [box(10, 8, 0, 8)]) === undefined, 'Modell ohne Beine: dazu lässt sich nichts sagen')
  const smd = part('U1', [pad('1', -2, 0, { type: 'smd', drill: undefined }), pad('2', 2, 0, { type: 'smd', drill: undefined })])
  ok(/Maßeinheit/.test(why(smd, [box(0.005, 0.003, 0, 0.001)]) ?? '') && /Maßeinheit/.test(why(smd, [box(127, 76, 0, 25)]) ?? ''), 'Meter oder Zoll statt Millimeter fallen auf')
  ok(/neben den Pads/.test(why(smd, [box(5, 3, 0, 1, 20)]) ?? '') && /schwebte/.test(why(smd, [box(5, 3, 6, 7)]) ?? ''), 'weit daneben oder in der Luft')
  ok(modelDoubt(smd, modelFacts(smd, model(), [box(5, 3, 6, 7)])!, false) === undefined, 'eines von mehreren Modellen wird nicht allein beurteilt')
  const edge = part('J9', [pad('1', 0, 0, { type: 'smd', drill: undefined, size: { x: 5, y: 5 } })], { props: { Height: '6.5mm' }, lib: 'Eigen:CONN-SMD_SMA-KE' })
  ok(why(edge, [box(6.4, 13, -2.8, 3.7)]) === undefined, 'Buchse an der Platinenkante reicht auf beide Seiten: Höhe zählt im Ganzen')
}
console.log('Abgelehnt heißt: nächste Quelle, sonst Ersatzkörper')
{
  const found = { path: '${KICAD8_3DMODEL_DIR}/X.3dshapes/Falsch.step', offset: [0, 0, 0], scale: [1, 1, 1], rotate: [0, 0, 0], src: 'kicad' } as unknown as Footprint['found']
  const f = part('J1', two, { found }), pts = new Map([['far', [box(10, 8, 0, 8), box(0.8, 0.8, -3, 0, 0, 3)]]]), judge = modelJudge(() => pts.get('far')), p = planModels(plate([f]), () => true, undefined, judge)
  ok(!p.parts[0].use.length && p.parts[0].wrong?.length === 1 && !p.want.size, 'das falsche Modell wird nicht gezeigt, der Grund bleibt')
  ok(planModels(plate([f]), () => true).parts[0].use.length === 1, 'ohne Prüfung stünde es da')
  const own = planModels(plate([f]), () => true, () => model({ key: 'eigen' }), judge); ok(own.parts[0].from === 'own' && own.parts[0].use.length === 1, 'von Hand zugewiesen gilt immer')
  const known = new Map<string, AutoModel>([[autoKey(f), { model: found!, src: 'kicad', detail: '', miss: [] }]])
  ok(rejectWrong(p, known) && !known.size && !rejectWrong(p, known), 'die Suche beginnt genau einmal neu')
  known.set(autoKey(f), { model: null, src: 'none', detail: '', miss: ['wrong'] })
  ok(!applyAuto(plate([f]), known, () => true).footprints[0].found, 'der abgelehnte Fund verschwindet aus dem Projekt')
}
console.log('Schraubanschluss')
{
  const four = [[-4, -4], [4, -4], [4, 4], [-4, 4]].map(([x, y], i) => pad(String(i + 1), x, y, { drill: { d: 1.6 }, size: { x: 2.6, y: 2.6 } })), k = classify(part('XG1', four, { lib: 'Eigen:TH-4_L11.0-W11.0', props: { Height: '9.6mm' } }))
  ok(k.style === 'bolt' && near(k.h, 9.6) && /Schraubanschluss/.test(k.label), `vier starke Beine an einem Netz: Schraubanschluss, ${k.h} mm hoch laut Datei`)
  ok(classify(part('XG1', four.map((p, i) => ({ ...p, net: 1 + i % 2 })), { lib: 'Eigen:TH-4_L11.0-W11.0' })).style !== 'bolt', 'verschiedene Netze: kein Schraubanschluss')
}
console.log('Poti mit waagerechter Achse')
{
  const legs3 = [pad('1', 0, -2.5), pad('2', 0, 0), pad('3', 0, 2.5)], shape = (x1: number): Footprint['localGraphics'] => [{ layer: 'F.SilkS', shape: { t: 'poly', pts: [{ x: -5, y: -5.5 }, { x: x1, y: -5.5 }, { x: x1, y: 5.5 }, { x: -5, y: 5.5 }], w: 0.1, fill: false } }]
  const k = classify(part('RV1', legs3, { lib: 'Eigen:RES-ADJ-TH_RK09L12B0', localGraphics: shape(22) })), t = classify(part('RV2', legs3, { lib: 'Eigen:RES-ADJ-TH_3296W', localGraphics: shape(5) }))
  ok(k.style === 'knob' && k.flat === true && k.open === 0 && k.h > 8, 'Achse liegt und zeigt über die Pads hinaus: Poti, kein Trimmer'); ok(t.style === 'trim', 'Trimmer bleibt Trimmer')
}
console.log('Nur aufgedruckte Teile')
{
  const text = (t: string, x: number, y: number, o: Partial<TextItem> = {}): TextItem => ({ layer: 'F.SilkS', text: t, at: { x, y }, rot: 0, size: 1.5, thickness: 0.2, mirror: false, ...o })
  const ring = (x: number, y: number, r: number): Graphic => ({ layer: 'F.SilkS', shape: { t: 'poly', pts: Array.from({ length: 48 }, (_, i) => ({ x: x + r * Math.cos(i * Math.PI / 24), y: y + r * Math.sin(i * Math.PI / 24) })), w: 0.2, fill: false } })
  const rect = (x0: number, y0: number, x1: number, y1: number): Graphic => ({ layer: 'F.SilkS', shape: { t: 'poly', pts: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }], w: 0.2, fill: false } })
  const of = (graphics: Graphic[], texts: TextItem[], fps: Footprint[] = []) => drawnParts(plate(fps, { graphics, texts }))
  const L = [ring(50, 50, 27)], LT = [text('L3  15 uH', 50, 40), text('2x T200-2, 25 Wdg.', 50, 60)], l = of(L, LT)[0]
  ok(l?.what === 'ring' && l.ref === 'L3' && l.turns === 25 && near(l.core!, 50.8) && l.h > 27 && l.h < 36, 'Ringkerndrossel: Kern, Windungen und Stapel aus der Schrift')
  const t = of([rect(20, 20, 70, 71)], [text('T1  ETD49', 45, 40)])[0]; ok(t?.what === 'block' && t.h > 30 && t.h < 45, 'Übertrager mit ETD-Kern im Rechteck')
  ok(!of(L, [text('L3', 50, 40)]).length && !of(L, [text('T200-2, 25 Wdg.', 50, 40)]).length, 'Bezeichner allein oder Kern allein genügt nicht')
  ok(!of([rect(20, 20, 70, 71)], [text('T1', 45, 40)]).length && !of(L, [text('T1  ETD49', 50, 40)]).length && !of([rect(20, 20, 70, 71)], [text('L3  T200-2', 45, 40)]).length, 'Kernform und Umriss müssen zusammenpassen')
  ok(!of([ring(50, 50, 10)], [text('L3  T200-2', 50, 50)]).length, 'Kern größer als der Kreis: nichts')
  ok(!of([{ ...L[0], logo: 'a' }], LT).length && !of([{ ...L[0], layer: 'F.Fab' }], LT).length, 'Logo und andere Lagen: nichts')
  ok(!of([rect(1, 1, 199, 99)], [text('T1  ETD49', 45, 40)]).length && !of([ring(50, 50, 27)], [text('Rev 1.3', 50, 50), text('T-Shirt AG', 50, 55)]).length, 'Rahmenlinie und Logokreis mit Beschriftung: nichts')
  ok(!of(L, LT, [part('L3', two)]).length && !of(L, LT, [part('X1', two, { at: { x: 50, y: 50 }, lib: 'Eigen:CONN-TH_2P' })]).length, 'gibt es das Bauteil, bleibt der Umriss Zierde')
  const nut = (ref: string, x: number, net = 1) => part(ref, [[-4, -4], [4, -4], [4, 4], [-4, 4]].map(([dx, dy], i) => pad(String(i + 1), dx, dy, { at: { x: x + dx, y: 50 + dy }, drill: { d: 1.6 }, net })), { at: { x, y: 50 }, props: { Height: '9.6mm' } })
  const bar = of([], [text('STROMSCHIENE VIN  Cu 12 x 3', 100, 50)], [nut('XL1', 40), nut('XL2', 160)])[0]
  ok(bar?.what === 'bar' && near(bar.z0, 9.6) && near(bar.h, 12.6) && near(bar.w, 12) && bar.l > 120 && bar.l < 140, 'Schiene liegt auf den Schraubanschlüssen ihrer Flucht')
  ok(!of([], [text('STROMSCHIENE VIN  Cu 12 x 3', 100, 50)], [nut('XL1', 40), nut('XL2', 160, 2)]).length && !of([], [text('STROMSCHIENE VIN  Cu 12 x 3', 100, 80)], [nut('XL1', 40), nut('XL2', 160)]).length, 'andere Netze oder daneben: keine Schiene')
  const open = plate([nut('XL1', 40), nut('XL2', 160)], { texts: [text('STROMSCHIENE VIN', 100, 50)] }); ok(!drawnParts(open).length && printedOnly(open).length === 1, 'ohne Querschnitt wird sie nur gemeldet, nicht gezeigt')
  const note = designReview(plate([], { graphics: L, texts: LT })).filter(f => f.rule === 'print-only')
  ok(note.length === 1 && note[0].severity === 'info' && /L3/.test(note[0].title) && /Stückliste, Prüfung und Wärmerechnung/.test(note[0].detail), 'Hinweis der Prüfung: nur aufgedruckt, kein Bauteil')
  const m = looseBodies(plate([]), [l, t, bar]), ext = (i: number, a: number) => { let lo = 1e9, hi = -1e9; for (const x of m.meshes.get(m.models[i].key)!) for (let k = a; k < x.position.length; k += 3) { lo = Math.min(lo, x.position[k]); hi = Math.max(hi, x.position[k]) } return [lo, hi] }
  ok(m.models.length === 3 && [0, 1, 2].every(i => { const d = [l, t, bar][i], X = ext(i, 0), Y = ext(i, 1), Z = ext(i, 2); return X[1] - X[0] < d.l + 0.6 && Y[1] - Y[0] < d.w + 0.6 && Z[1] < d.h + 0.6 && Z[1] > d.h * 0.85 && Z[0] > -0.2 }), 'gezeichnete Körper bleiben in ihrem Umriss und ihrer Höhe')
}
console.log('Freie Körper der Projektdatei')
{
  const d = { shellType: '3D Body', path: [['R', 1000, -1000, 400, 200, 0, 0]], attrs: { layer: 54, overrideHeight: 393.7008, standoffHeight: 39.37008, entityColor: '#804020' } }, b = freeBody(d)
  ok(b.length === 1 && b[0].side === 'top' && near(b[0].z0, 1) && near(b[0].z1, 10) && b[0].color === '#804020', 'Umriss, Höhe und Farbe')
  ok(!freeBody({ ...d, shellType: 'T&B' }).length && !freeBody({ ...d, attrs: { ...d.attrs, overrideHeight: 0 } }).length, 'Gehäuseschalen und Körper ohne Höhe nicht')
  const low = freeBody({ ...d, attrs: { ...d.attrs, layer: 55 } }), v: Vec2[] = low[0].outline
  ok(low[0].side === 'bottom' && looseBodies(plate([], { freeBodies: low }), []).models[0].side === 'bottom' && v.length > 3, 'Körper auf der Unterseite')
}
console.log(bad ? `${bad} FEHLER` : 'alles in Ordnung')
if (bad) process.exit(1)
