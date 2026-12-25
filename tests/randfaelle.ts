// Randfälle in Regelprüfung, Bearbeiten, Strom und Freigaben, an kleinen selbst gebauten Platinen:  npx tsx tests/randfaelle.ts
import { runDrc, neckSegments } from '../src/core/drc'
import { copperNear } from '../src/core/case/checks'
import { netElectrics } from '../src/core/current/overview'
import { simulateCurrent } from '../src/core/current/solver'
import { restoreRings } from '../src/core/edit/barrels'
import { addTeardrops, stitchVias, teardropCount } from '../src/core/edit/finish'
import { setLayerCount, stackNames } from '../src/core/edit/layers'
import { tuneNet } from '../src/core/edit/lengths'
import { refillZones } from '../src/core/edit/pour'
import { loadProject, saveProject } from '../src/core/edit/project'
import { cleanExtras } from '../src/core/edit/projectExtras'
import { arcPoints, distToSegment, drillAxis } from '../src/core/geom'
import { approvalState, approve } from '../src/core/review/approvals'
import { colorsOnly, defaultRules, rulesOf, sanitizeRules, type DesignRules } from '../src/core/rules'
import { emptyBoard } from '../src/core/schematic/toBoard'
import type { Board, Footprint, Pad, Pour, Track, Vec2, Via, Zone } from '../src/core/model'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FEHLER '} ${m}`); if (!c) failed++ }
const P = (x: number, y: number): Vec2 => ({ x, y }), box = (x0: number, y0: number, x1: number, y1: number) => [P(x0, y0), P(x1, y0), P(x1, y1), P(x0, y1)]
const pad = (num: string, x: number, y: number, net: number, o: Partial<Pad> = {}): Pad => ({ num, type: 'smd', shape: 'rect', at: P(x, y), local: P(0, 0), rot: 0, size: P(1, 1), rratio: 0, layers: ['F.Cu', 'F.Mask'], net, ...o })
const fp = (ref: string, pads: Pad[]): Footprint => ({ ref, value: '', lib: 'T:P', at: pads[0].at, rot: 0, side: 'top', pads, graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: false })
const tr = (net: number, a: Vec2, b: Vec2, w = 0.2, layer = 'F.Cu', m?: Vec2): Track => ({ layer, a, b, w, net, ...(m ? { m } : {}) })
const pour = (layer: string, net: number): Pour => ({ layer, net, outline: box(0, 0, 40, 30), clearance: 0.2, edgeClearance: 0.3, minWidth: 0.2, connect: 'solid', thermalGap: 0.25, spokeWidth: 0.4, removeIslands: false, priority: 0 })
const mk = (o: Partial<Board> = {}, layers = 2): Board => { const cu = stackNames(layers), b: Board = { ...emptyBoard('Rand', 40, 30), copperLayers: cu, copperThickness: Object.fromEntries(cu.map(l => [l, 0.035])), nets: ['', 'GND', 'A', 'B'], ...o }; return { ...b, rules: { ...defaultRules(b), ...o.rules } } }
const near = (a: number | undefined, b: number, tol: number) => a !== undefined && Math.abs(a - b) <= tol
/** Punkt auf dem Kreis um c, Winkel in Grad */
const on = (c: Vec2, r: number, deg: number) => P(c.x + r * Math.cos(deg * Math.PI / 180), c.y + r * Math.sin(deg * Math.PI / 180))

console.log('Regelprüfung')
{
  // Pads eines Bauteils: 0,06 mm auseinander kann der Fertiger nicht, 0,15 mm schon; gleiches Netz und Teile neben der Platine zählen nicht
  const duo = (gap: number, net = 3, x = 10) => runDrc(mk({ footprints: [fp('U1', [pad('1', x, 10, 2), pad('2', x + 1 + gap, 10, net)])] })).violations.filter(v => v.kind === 'clearance' || v.kind === 'short').map(v => `${v.severity} ${v.kind}`).join()
  ok(duo(0.06) === 'warn clearance' && duo(0.15) === '' && duo(0.06, 2) === '' && duo(-0.2) === 'error short' && duo(0.06, 3, 80) === '', 'Pads im selben Bauteil enger als die Fertigungsgrenze: Hinweis')
  const area = box(10, 10, 20, 20), z = (o: Partial<Zone>): Zone => ({ layer: 'F.Cu', net: 1, polys: [box(12, 12, 14, 14)], filled: true, ...o })
  const hit = (zone: Zone, bans: ('pour' | 'track')[] = ['pour']) => runDrc(mk({ zones: [zone], pours: [pour('F.Cu', 1)], pourCutouts: [{ layer: 'F.Cu', poly: area, bans }] })).violations.filter(v => v.kind === 'keepout').map(v => v.severity).join()
  ok(hit(z({ pour: 0 })) === 'error' && hit(z({})) === 'warn', 'Kupfer im Sperrbereich für Flächen: Fläche mit Vorgabe Fehler, Form ohne Vorgabe (eingelesen oder gezeichnet) Hinweis')
  ok(hit(z({ tear: true })) === '' && hit(z({}), ['track']) === '' && hit(z({ polys: [box(22, 12, 24, 14)] })) === '', 'Teardrop, anderes Verbot und Kupfer daneben: keine Meldung')
  // Bogen: Sehne 1,2 mm, Weg π·0,6 = 1,88 mm – länger als ein Hals sein darf (1,1 + 0,3 mm)
  const neck = (b: Vec2, m?: Vec2) => neckSegments(mk({ footprints: [fp('U1', [pad('1', 5, 5, 2)])], tracks: [tr(2, P(5, 5), b, 0.2, 'F.Cu', m)] }), 0.15, () => 0.8).size
  ok(neck(P(6.2, 5)) === 1 && neck(P(6.2, 5), P(5.6, 5.6)) === 0, 'Einschnürung im Bogen: gezählt wird der Weg, nicht die Sehne')
}

console.log('Nähen, Teardrops, Restringe')
{
  // Masse auf beiden Lagen, in der Mitte ein Teil, das viel Abstand braucht
  const stitched = (p: Pad, o: Partial<Board> = {}) => { const b = refillZones(mk({ pours: [pour('F.Cu', 1), pour('B.Cu', 1)], footprints: [fp('H1', [p])], ...o })).board; return stitchVias(b, { net: 1, pitch: 0.7, d: 0.6, drill: 0.3, stagger: false }).board }
  const gap = (b: Board, p: Pad) => { const h = drillAxis(p); return Math.min(...b.vias.map(v => distToSegment(v.at, h.a, h.b) - h.r - v.d / 2)) }
  const long = pad('', 20, 15, 0, { type: 'np_thru', shape: 'circle', size: P(1, 1), drill: { d: 1, w: 9 }, layers: ['*.Cu'] })
  // Flächen dicht heran, damit nur die Prüfung des Nähens den Abstand hält
  const zones: Zone[] = ['F.Cu', 'B.Cu'].map(layer => ({ layer, net: 1, polys: [box(0.5, 0.5, 39.5, 29.5)], filled: true })), raw = (p: Pad, rules: Partial<DesignRules> = {}) => stitchVias(mk({ zones, footprints: [fp('H1', [p])], rules: rules as DesignRules }), { net: 1, pitch: 0.7, d: 0.6, drill: 0.3, stagger: false }).board
  const a = raw(long); ok(a.vias.length > 500 && gap(a, long) >= 0.2 - 1e-6, `Langloch 1 × 9 mm in einem Pad 1 × 1 mm: kein Via im Loch (kleinster Abstand ${gap(a, long).toFixed(2)} mm)`)
  const off = { ...long, drill: { d: 1, off: P(4, 0) } }, c = raw(off); ok(gap(c, off) >= 0.2 - 1e-6, `Bohrung 4 mm neben der Pad-Mitte: ${gap(c, off).toFixed(2)} mm`)
  const hv = pad('1', 20, 15, 3), d = raw(hv, { classes: [{ name: 'HV', nets: ['B'], clearance: 4 }] }), e = Math.min(...d.vias.map(v => Math.max(Math.abs(v.at.x - 20), Math.abs(v.at.y - 15)) - 0.5 - 0.3)); ok(e >= 4 / Math.SQRT2 - 0.3 && d.vias.every(v => Math.hypot(Math.max(0, Math.abs(v.at.x - 20) - 0.5), Math.max(0, Math.abs(v.at.y - 15) - 0.5)) - 0.3 >= 4 - 1e-6), 'Netzklasse mit 4 mm Abstand wird rundum gehalten')
  ok(stitched(long).vias.length > 0, 'auch mit gegossenen Flächen werden Vias gesetzt')
  // Teardrop neben einem Loch mit eigenem Abstand
  const drop = (clearance?: number) => teardropCount(addTeardrops(mk({ footprints: [fp('U1', [pad('1', 10, 10, 2, { size: P(2, 2) })]), fp('H1', [pad('', 11.8, 11.8, 0, { type: 'np_thru', shape: 'circle', size: P(1, 1), drill: { d: 1 }, layers: ['*.Cu'], clearance })])], tracks: [tr(2, P(10, 10), P(20, 10), 0.3)] })).board)
  ok(drop() === 1 && drop(1.5) === 0, 'Teardrop entfällt, wenn das Loch daneben mehr Abstand verlangt')

  const INNER = ['In1.Cu', 'In2.Cu'], via = (x: number, y: number): Via => ({ at: P(x, y), d: 0.6, drill: 0.3, net: 1, bare: INNER }), bare = (b: Board) => restoreRings(b).vias[0].bare?.join() ?? ''
  const hole = (x0: number, x1: number, layer = 'In1.Cu'): Board => mk({ vias: [via(15, 15)], pours: [pour('In1.Cu', 1)], pourCutouts: [{ layer, poly: box(x0, 10, x1, 20) }] }, 4)
  ok(bare(mk({ vias: [via(15, 15)], pours: [pour('In1.Cu', 1)] }, 4)) === 'In2.Cu', 'Via in der eigenen Fläche: Ring kommt zurück')
  ok(bare(hole(10, 20)) === INNER.join() && bare(hole(10, 20, '*')) === INNER.join(), 'Via in einer Aussparung der Fläche: kein Ring')
  ok(bare(hole(10, 15.1)) === 'In2.Cu' && bare(hole(10, 20, 'In2.Cu')) === 'In2.Cu', 'Bohrung ragt aus der Aussparung oder die Aussparung liegt auf einer anderen Lage: Ring bleibt')
  // lange Bahn quer über das Ende eines Langlochs, weder Bahnende noch Lochmitte in der Nähe
  const slot = pad('1', 15, 15, 1, { type: 'thru', shape: 'oval', size: P(2, 6), drill: { d: 1, w: 5 }, layers: ['F.Cu', 'In2.Cu', 'B.Cu'], bare: ['In1.Cu'] })
  const across = restoreRings(mk({ footprints: [fp('J1', [slot])], tracks: [tr(1, P(5, 13.2), P(30, 13.2), 0.2, 'In1.Cu')] }, 4)).footprints[0].pads[0]
  ok(!across.bare && across.layers.includes('In1.Cu'), 'Bahn quer über ein Langloch: Ring kommt zurück')
}

console.log('Längen, Lagen, Projektdatei')
{
  // Sackloch auf den unteren Lagen neben der Bahn oben stört den Mäander nicht, ein durchgehendes schon
  const tune = (span?: [string, string]) => { const v = Array.from({ length: 54 }, (_, i): Via => ({ at: P(7 + (i >> 1), i % 2 ? 15.6 : 14.4), d: 0.6, drill: 0.3, net: 2, ...(span ? { span } : {}) })); return tuneNet(mk({ footprints: [fp('U1', [pad('1', 5, 15, 2)]), fp('U2', [pad('1', 35, 15, 2)])], tracks: [tr(2, P(5, 15), P(35, 15))], vias: v }, 4), 2, 36, { maxAmp: 0.8, sides: 'both' }) }
  ok(tune(['In1.Cu', 'B.Cu']).meanders === 1 && tune().meanders === 0, 'Mäander weicht nur Vias aus, die auf seiner Lage Kupfer haben')
  // Bahn oben – Sackloch – Bahn auf In1; In1 fällt weg
  const blind = mk({ footprints: [fp('U1', [pad('1', 5, 15, 2)]), fp('U2', [pad('1', 20, 15, 2, { layers: ['B.Cu'] })])], tracks: [tr(2, P(5, 15), P(10, 15)), tr(2, P(10, 15), P(20, 15), 0.2, 'B.Cu')], vias: [{ at: P(10, 15), d: 0.6, drill: 0.3, net: 2, span: ['F.Cu', 'In2.Cu'] }, { at: P(20, 15), d: 0.6, drill: 0.3, net: 2, span: ['In2.Cu', 'B.Cu'] }] }, 4)
  const cut = setLayerCount(blind, { n: 2, dispose: 'delete' })
  ok(cut.viasRemoved === 2 && cut.reroute.includes(2), `Lagen weg, Sacklöcher entfallen: Netz zum Neuverlegen gemeldet (${cut.viasRemoved} Vias)`)
  const spare = setLayerCount({ ...blind, tracks: [tr(2, P(5, 15), P(20, 15))], footprints: [blind.footprints[0], fp('U2', [pad('1', 20, 15, 2)])] }, { n: 2, dispose: 'delete' })
  ok(spare.viasRemoved === 2 && !spare.reroute.includes(2), 'war das Via überflüssig, bleibt das Netz verbunden und wird nicht gemeldet')
  const evil = { ...mk(), sketches: JSON.parse('{"__proto__": {"points": []}}') } as Board
  ok(cleanExtras(evil) === 1 && Object.keys(evil.sketches ?? {}).length === 0, 'Skizze mit dem Namen __proto__ fällt weg und wird gezählt')
}

console.log('Regeln und Freigaben')
{
  const r = rulesOf(mk()), turn = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).reverse()) as T
  const full: DesignRules = { ...r, viaStd: { d: 0.6, drill: 0.3 }, partClearance: { U1: 0.1, U2: 0.12 }, classes: [{ name: 'P', nets: ['A', 'B'], trackWidth: 0.5, color: '#112233' }] }
  const other: DesignRules = { ...turn(full), viaStd: turn(full.viaStd!), partClearance: turn(full.partClearance!), classes: [turn({ ...full.classes[0], color: '#445566' })] }
  ok(colorsOnly(full, other) && !colorsOnly(full, { ...other, viaStd: { d: 0.7, drill: 0.3 } }) && !colorsOnly(full, { ...other, classes: [{ ...other.classes[0], nets: ['B', 'A'] }] }), 'nur Farben geändert: Reihenfolge der Felder zählt nicht, Werte und Netzliste schon')
  const s = sanitizeRules(JSON.parse('{"clearance":0.2,"classes":[],"netCurrent":[1,2],"partClearance":{"U1":0.1},"diffPairs":[{"name":"D","p":"A","n":"B","gap":1e999},{"name":"E","p":"A","n":"B","gap":0.2}]}'))!
  ok(s.netCurrent === undefined && s.partClearance?.U1 === 0.1 && s.diffPairs?.map(p => p.name).join() === 'E', 'Liste statt Zuordnung und unendlicher Abstand fallen weg')
  const amps = (a: number): Board => { const b = mk(); return { ...b, rules: { ...rulesOf(b), netCurrent: { A: a } } } }, state = (a: number, b: number) => approvalState({ ...amps(b), approvals: approve(amps(a), 'spec', 1).approvals }, 'spec').state
  ok(state(1e-5, 4e-5) === 'changed' && state(1e-5, 1e-5) === 'ok' && state(2, 2.00000001) === 'ok', 'Freigabe: 10 µA → 40 µA ist eine Änderung, Rechenrauschen nicht')
  const kept = loadProject(saveProject(approve(amps(1.2345e-5), 'spec', 1))); ok(approvalState(kept, 'spec').state === 'ok', 'kleiner Strom übersteht Speichern und Laden')
}

console.log('Gehäuse: Leiterbahn im Bogen um ein Loch')
{
  const c = P(20, 15), arc = (r: number) => tr(2, on(c, r, 0), on(c, r, 180), 0.2, 'F.Cu', on(c, r, 90)), n = (t: Track, r: number) => copperNear(mk({ tracks: [t] }), c, r, 'top').length
  ok(n(arc(4), 3) === 0 && n(arc(2.5), 3) === 1, 'Bogen mit 4 mm Halbmesser um einen 3-mm-Kopf: frei, obwohl die Sehne hindurchgeht')
  const side = tr(2, P(17, 20), P(23, 20), 0.2, 'F.Cu', P(20, 16)); ok(n(side, 3) === 1 && n({ ...side, m: undefined }, 3) === 0, 'Bogenbauch unter dem Kopf wird gefunden')
}

console.log('Strom')
{
  // Hülse ohne Ring auf In1 (Bohrung 1 mm, Wand 18 µm): die Bahn streift die Wand an einer beliebigen Stelle
  const run = (deg: number, w = 0.05) => {
    const c = P(20, 15), far = on(c, 8, deg), hole = (x: number, y: number): Via => ({ at: P(x, y), d: 1.6, drill: 1, net: 2, bare: ['In1.Cu'] })
    const b = mk({ vias: [hole(c.x, c.y)], tracks: [tr(2, P(10, 15), c, 1), tr(2, on(c, 0.5, deg), far, w, 'In1.Cu')], footprints: [fp('U1', [pad('1', 10, 15, 2)]), fp('U2', [pad('1', far.x, far.y, 2, { layers: ['In1.Cu'] })])] }, 4)
    const r = simulateCurrent(b, 'A', [{ ref: 'U1', pad: '1', role: 'source', current: 0 }, { ref: 'U2', pad: '1', role: 'load', current: 0.1 }], { maxCells: 60000, copperTemp: 25 }); return r.loads[0].connected
  }
  const w = [0, 11, 22.5, 37, 45, 90, 101, 200, 333].filter(d => !run(d)); ok(!w.length, 'schmale Bahn an einer Hülse ohne Ring ist aus jeder Richtung verbunden' + (w.length ? `, nicht bei ${w.join(', ')}°` : ''))

  // Differenzpaar aus zwei Geraden und einem gleichlaufenden Viertelkreis dazwischen
  const Q = P(20, 10), leg = (net: number, r: number): Track[] => [tr(net, P(10, 10 + r), P(20, 10 + r)), tr(net, on(Q, r, 90), on(Q, r, 0), 0.2, 'F.Cu', on(Q, r, 45)), tr(net, P(20 + r, 10), P(20 + r, 4))]
  const both = (net: number, r: number) => [fp('U' + net, [pad('1', 10, 10 + r, net, { size: P(0.2, 0.2) })]), fp('J' + net, [pad('1', 20 + r, 4, net, { size: P(0.2, 0.2) })])]
  const b = mk({ nets: ['', 'GND', 'D_P', 'D_N'], footprints: [...both(2, 5), ...both(3, 5.4)], tracks: [...leg(2, 5), ...leg(3, 5.4)], zones: [{ layer: 'B.Cu', net: 1, polys: [box(0, 0, 40, 30)], filled: true }], rules: { diffPairs: [{ name: 'D', p: 'D_P', n: 'D_N', gap: 0.2 }] } as DesignRules })
  const z = netElectrics(b, { targets: { D: { ohm: 100, tol: 0.5 } } }).pairs.find(p => p.name === 'D')?.z
  ok(near(z?.gap, 0.2, 0.002) && near(z?.share, 1, 0.01), `Paar im Bogen zählt als geführt: ${((z?.share ?? 0) * 100).toFixed(0)} % der Länge, Abstand ${z?.gap.toFixed(3)} mm`)

  // Bahn als Viertelkreis: nur um den Scheitel liegt eine Fläche darunter → für die Erwärmung gilt sie als frei
  const A = P(20, 5), curve = tr(2, on(A, 15, 0), on(A, 15, 90), 1, 'F.Cu', on(A, 15, 45)), rise = (poly: Vec2[]) => netElectrics(mk({ footprints: [fp('U1', [pad('1', curve.a.x, curve.a.y, 2)]), fp('U2', [pad('1', curve.b.x, curve.b.y, 2)])], tracks: [curve], zones: [{ layer: 'B.Cu', net: 1, polys: [poly], filled: true }], rules: { netCurrent: { A: 3 } } as unknown as DesignRules })).nets.find(n => n.name === 'A')?.rise?.from
  const top = on(A, 15, 45), mid = arcPoints(curve.a, curve.m!, curve.b, 0.2); ok(mid.length > 10 && rise(box(top.x - 1, top.y - 1, top.x + 1, top.y + 1)) === 'IPC-2152' && rise(box(0, 0, 40, 30)) === 'IPC-2221', 'Bogen nur am Scheitel über einer Fläche zählt nicht als abgedeckt')
}

console.log('Versetzte Bohrung')
{
  // Pads nur oben, Bohrung 2 mm neben der Padmitte: unten trifft die Fläche nur die Hülsen
  const off = (x: number) => pad('1', x, 10, 2, { type: 'thru', size: P(6, 2), layers: ['F.Cu'], drill: { d: 1, w: 1, h: 1, off: P(0, 2) } as Pad['drill'] })
  const open = (y0: number, y1: number) => runDrc(mk({ footprints: [fp('U1', [off(8)]), fp('U2', [off(28)])], zones: [{ layer: 'B.Cu', net: 2, polys: [box(4, y0, 32, y1)], filled: true }] })).openNets
  ok(open(11, 14) === 0 && open(16, 18) === 1, 'Hülse ohne Ring ist an der Bohrung angeschlossen, nicht an der Padmitte')
}

console.log(failed ? `\n${failed} FEHLER` : '\nRandfälle: alles in Ordnung')
process.exit(failed ? 1 : 0)
