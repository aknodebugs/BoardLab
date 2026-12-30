// Abstandsregeln an Paaren, Pads, Bohrungen und Kanten – gleich gerechnet in Regelprüfung, Fläche, Wegsuche, Schieben und
// Autorouter-Übergabe:  npx tsx tests/padRules.ts
import { runDrc, type DrcKind } from '../src/core/drc'
import { defaultRules, fabFor, limitsOf, fileRules, netRules, padClearance, pairClearance, rulesBelowFab, rulesOf, sanitizeRules, skewLimit, usualSizes, type DesignRules } from '../src/core/rules'
import { clearFillMemo, fillInside, orderByFills, refillZones } from '../src/core/edit/pour'
import { buildRouteGrid, segmentFree } from '../src/core/edit/pathfind'
import { shoveRoute } from '../src/core/edit/shove'
import { exportDsn } from '../src/core/export/dsn'
import { loadProject, saveProject } from '../src/core/edit/project'
import { emptyBoard } from '../src/core/schematic/toBoard'
import { distToLoop, pointInPoly } from '../src/core/geom'
import type { Board, Footprint, Pad, Pour, Track, Vec2, Via } from '../src/core/model'
import { flipFootprint, moveFootprint, placeFootprint, removeItems, rotateFootprint } from '../src/core/edit/edit'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FEHLER '} ${m}`); if (!c) failed++ }
const near = (a: number | undefined, b: number, tol = 0.01) => a !== undefined && Math.abs(a - b) <= tol

const box = (x0: number, y0: number, x1: number, y1: number): Vec2[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]
const pad = (num: string, x: number, y: number, net: number, more: Partial<Pad> = {}): Pad => ({ num, type: 'smd', shape: 'rect', at: { x, y }, local: { x: 0, y: 0 }, rot: 0, rratio: 0, size: { x: 1, y: 1 }, layers: ['F.Cu', 'F.Mask', 'F.Paste'], net, ...more })
const fp = (ref: string, pads: Pad[], more: Partial<Footprint> = {}): Footprint => ({ ref, value: '', lib: 'T:P', at: pads[0].at, rot: 0, side: 'top', pads, graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: false, ...more })
const tr = (net: number, x0: number, y0: number, x1: number, y1: number, w = 0.2, layer = 'F.Cu'): Track => ({ layer, a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, w, net })
const pour = (net: number, more: Partial<Pour> = {}): Pour => ({ layer: 'F.Cu', net, outline: box(0, 0, 40, 30), clearance: 0.2, edgeClearance: 0.3, minWidth: 0.2, connect: 'relief', thermalGap: 0.25, spokeWidth: 0.4, removeIslands: false, priority: 0, ...more })
const base = (more: Partial<Board> = {}, rules: Partial<DesignRules> = {}): Board => { const b: Board = { ...emptyBoard('Regeln', 40, 30), nets: ['', 'GND', 'A', 'B', 'USB_P', 'USB_N'], ...more }; return { ...b, rules: { ...defaultRules(b), clearance: 0.2, ...rules } } }
const found = (b: Board, k: DrcKind) => runDrc(b).violations.filter(v => v.kind === k)
const sev = (b: Board, k: DrcKind) => found(b, k).map(v => v.severity).join()
/** kleinster Abstand der Füllung eines Netzes zu einem Punkt (0 = im Kupfer) */
const gap = (b: Board, p: Vec2, net = 1, layer = 'F.Cu') => Math.min(...b.zones.filter(z => z.net === net && z.layer === layer).flatMap(z => z.polys.map((q, i) => { const hs = z.holes?.[i] ?? []; return pointInPoly(p.x, p.y, q) && !hs.some(h => pointInPoly(p.x, p.y, h)) ? 0 : Math.min(...[q, ...hs].map(l => distToLoop(p, l))) })))

console.log('Abstand zweier Netze')
{
  const pairs = [{ name: 'USB', p: 'USB_P', n: 'USB_N', gap: 0.13 }]
  const b = base({}, { diffPairs: pairs, classes: [{ name: 'Netz', nets: ['A', 'B'], clearance: 1, inner: 3 }] }), nr = netRules(b)
  ok(pairClearance(nr, 4, 5, 0.2) === 0.13 && pairClearance(nr, 5, 4, 0.2) === 0.13 && pairClearance(nr, 4, 1, 0.2) === 0.2, 'Differenzpaar: sein Spalt untereinander, sonst die Grundregel')
  ok(pairClearance(nr, 2, 3, 0.2) === 3 && pairClearance(nr, 2, 1, 0.2) === 1 && pairClearance(nr, 1, 99, 0.2) === 0.2, 'Klasse: eigener Abstand untereinander, der größere nach außen; unbekanntes Netz: Grundregel')
  const both = netRules(base({ nets: ['', 'P', 'N1', 'N2'] }, { diffPairs: [{ name: '1', p: 'P', n: 'N1', gap: 0.1 }, { name: '2', p: 'P', n: 'N2', gap: 0.15 }] }))
  ok([[1, 2], [2, 1]].every(([x, y]) => pairClearance(both, x, y, 0.2) === pairClearance(both, y, x, 0.2)) && pairClearance(both, 1, 3, 0.2) === 0.15, 'Netz in zwei Paaren: Reihenfolge der Netze ändert nichts')
  const t = (g: number, n1: number, n2: number) => ({ ...b, tracks: [tr(n1, 5, 5, 20, 5), tr(n2, 5, 5.2 + g, 20, 5.2 + g)] })
  ok(!found(t(0.14, 4, 5), 'clearance').length && sev(t(0.1, 4, 5), 'clearance') === 'error' && sev(t(0.14, 4, 1), 'clearance') === 'error', 'Regelprüfung: 0,14 mm im Paar erlaubt, 0,1 mm und gegen andere Netze nicht')
  const d = exportDsn({ ...b, rules: { ...b.rules!, classes: [] }, footprints: [fp('J1', [pad('1', 5, 5, 4), pad('2', 7, 5, 5), pad('3', 9, 5, 1)]), fp('J2', [pad('1', 25, 5, 4), pad('2', 27, 5, 5), pad('3', 29, 5, 1)])] }).text
  ok(/\(class \S+ "USB_P" "USB_N"/.test(d) && /\(clearance 130 \(type wire_wire/.test(d), 'Autorouter: das Paar bekommt eine eigene Klasse mit seinem Spalt')
}

console.log('Abstand an einem Pad')
{
  const rules = { ...defaultRules(base()), clearance: 0.2, partClearance: { J1: 0.12 } }
  const of = (p: Partial<Pad>, ref = 'U1', need = 0.2) => padClearance(rules, need, ref, p)
  ok(of({}) === 0.2 && of({}, 'J1') === 0.12 && of({ clearance: 0.5 }) === 0.5 && of({ clearance: 0.1 }) === 0.2, 'Netzregel, engeres Bauteil, Pad mit größerem Wunsch')
  ok(of({ clearance: 0.1, clearanceOnly: true }) === 0.1 && of({ clearance: 0.5, clearanceOnly: true }, 'J1') === 0.5 && of({ clearance: 0, clearanceOnly: true }) === 0.2, 'Wert an Stelle der Netzregel, kleiner wie größer; 0 heißt „keiner"')

  // Leiterbahn im Abstand g neben einem Pad (Rand bei x = 10,5)
  const at = (g: number, p: Partial<Pad>, r: Partial<DesignRules> = {}) => base({ footprints: [fp('U1', [pad('1', 10, 10, 2, p)])], tracks: [tr(3, 10.6 + g, 5, 10.6 + g, 15)] }, r)
  const own = { clearance: 0.12, clearanceOnly: true }
  ok(sev(at(0.1, own), 'clearance') === 'error' && near(found(at(0.1, own), 'clearance')[0].limit, 0.12, 1e-9), 'Regelprüfung: unter dem eigenen Wert Fehler')
  const hint = found(at(0.15, own), 'clearance')
  ok(hint.length === 1 && hint[0].severity === 'warn' && /unter der Netzregel/.test(hint[0].text) && /0,12 mm hinterlegt/.test(hint[0].text), 'Regelprüfung: zwischen eigenem Wert und Netzregel ein Hinweis – ' + hint[0]?.text)
  ok(!found(at(0.25, own), 'clearance').length && sev(at(0.15, {}), 'clearance') === 'error', 'Regelprüfung: über der Netzregel nichts; ohne eigenen Wert gilt die Netzregel')
  ok(sev(at(0.4, { clearance: 0.6, clearanceOnly: true }), 'clearance') === 'error' && sev(at(0.4, { clearance: 0.6 }), 'clearance') === 'warn' && !found(at(0.65, { clearance: 0.6, clearanceOnly: true }), 'clearance').length, 'Regelprüfung: größerer eigener Wert als Regel (Fehler) und als Wunsch (Hinweis)')
  ok(!found(at(0.15, {}, { partClearance: { U1: 0.12 } }), 'clearance').length, 'Regelprüfung: abweichender Abstand des Bauteils')
  // Kupfer enger, als der Fertiger zusagt, fällt auch dann auf, wenn die eigene Regel es erlaubt
  const fine = found(at(0.07, { clearance: 0.05, clearanceOnly: true }), 'clearance')
  ok(fine.some(v => v.severity === 'warn' && /als der Fertiger zusagt \(0,1 mm\)/.test(v.text)) && !fine.some(v => v.severity === 'error'), 'Regelprüfung: nach eigener Regel erlaubt, aber unter der Fertigungsgrenze: Hinweis mit Stelle')
  const loose = found(base({ tracks: [tr(2, 5, 5, 20, 5), tr(3, 5, 5.27, 20, 5.27)] }, { clearance: 0.05 }), 'clearance')
  ok(loose.length === 1 && loose[0].severity === 'warn' && near(loose[0].value, 0.07, 1e-3), 'Regelprüfung: Grundregel 0,05 mm, Bahnen 0,07 mm auseinander: gemeldet')

  // Fläche: hält genau den Wert des Pads
  const fill = (p: Partial<Pad>) => { const r = refillZones(base({ footprints: [fp('U1', [pad('1', 10, 10, 2, p)]), fp('U2', [pad('1', 30, 20, 1)])], pours: [pour(1)] })); return { g: gap(r.board, { x: 10, y: 10 }) - 0.5, bad: found(r.board, 'clearance').filter(v => v.severity === 'error').length } }
  const f = [{}, own, { clearance: 0.6, clearanceOnly: true }, { clearance: 0.6 }, { clearance: 0.1 }].map(fill)
  ok([0.2, 0.12, 0.6, 0.6, 0.2].every((w, i) => near(f[i].g, w, 0.008) && !f[i].bad), `Fläche hält ${f.map(x => x.g.toFixed(2)).join(' / ')} mm zum Pad (Netzregel / 0,12 statt / 0,6 statt / 0,6 mindestens / 0,1 mindestens)`)

  // Wegsuche: Gasse zwischen zwei Pads, 0,5 mm breit, Bahn 0,2 mm → 0,15 mm Luft je Seite
  const lane = (p: Partial<Pad>) => { const b = base({ footprints: [fp('U1', [pad('1', 10, 9.25, 2, p)]), fp('U2', [pad('1', 10, 10.75, 2, p)])] }); return { b, free: segmentFree(buildRouteGrid(b, 3, 0.2), 'F.Cu', { x: 5, y: 10 }, { x: 15, y: 10 }) } }
  ok(!lane({}).free && lane({ clearance: 0.08, clearanceOnly: true }).free && !lane({ clearance: 0.08 }).free && !lane({ clearance: 0.3, clearanceOnly: true }).free, 'Wegsuche: Gasse mit 0,15 mm Luft ist nur mit dem kleineren Wert am Pad frei')
  const push = (p: Partial<Pad>) => shoveRoute(lane(p).b, { layer: 'F.Cu', net: 3, w: 0.2, pts: [{ x: 5, y: 10 }, { x: 15, y: 10 }] }).ok
  ok(!push({}) && push({ clearance: 0.1, clearanceOnly: true }) && !push({ clearance: 0.1 }) && !push({ clearance: 0.3, clearanceOnly: true }), 'Schieben: dieselbe Entscheidung')
  const ko = (p: Partial<Pad>) => /\(keepout "" \((circle|polygon) F\.Cu/.test(exportDsn(base({ footprints: [fp('F1', [pad('', 10, 10, 0, p)])] })).text)
  ok(ko({ clearance: 0.6 }) && ko({ clearance: 0.6, clearanceOnly: true }) && !ko({ clearance: 0.1, clearanceOnly: true }) && !ko({}), 'Autorouter: Hof um ein Pad ohne Netz nur, wenn es mehr Platz verlangt')
}

console.log('Öffnungen in Lack und Paste sind kein Kupfer')
{
  const b = base({ footprints: [fp('U1', [pad('1', 10, 10, 2), pad('', 10, 10, 0, { size: { x: 2, y: 2 }, layers: ['F.Mask'] }), pad('', 10, 10, 0, { layers: ['F.Paste'] })]), fp('X1', [pad('1', 20, 10, 2), pad('', 20, 0.2, 0, { layers: ['F.Mask'] })])] })
  ok(!found(b, 'mask').length && !found(b, 'edge').length, 'keine Meldung zum Lötstoppsteg und keine zur Platinenkante')
}

console.log('Kante')
{
  const wide = base({ tracks: [tr(2, 5, 3.05, 35, 3.05, 6)], vias: [{ at: { x: 34, y: 20 }, d: 11.9, drill: 1, net: 3 }] })
  ok(found(wide, 'edge').length === 2 && found(wide, 'edge').every(v => near(v.value, 0.05, 0.002)), 'sehr breite Bahn und großes Via 0,05 mm vor der Kante werden gefunden')
  const art = base({ texts: [{ layer: 'F.Cu', text: 'III', at: { x: 2.4, y: 15 }, rot: 0, size: 2, thickness: 0.3, mirror: false }], graphics: [{ layer: 'F.Cu', shape: { t: 'line', a: { x: 5, y: 0.2 }, b: { x: 9, y: 0.2 }, w: 0.3 } }] })
  ok(sev(art, 'edge') === 'warn' && /2 Kupferzeichnungen/.test(found(art, 'edge')[0].text) && near(found(art, 'edge')[0].value, 0.05, 0.03), 'Kupfertext und Zeichnung an der Kante: ein Hinweis je Lage')
}

console.log('Bohrungen ohne Kupferring')
{
  const hole = (x: number, y: number) => pad('', x, y, 0, { type: 'np_thru', shape: 'circle', size: { x: 3, y: 3 }, drill: { d: 3 }, layers: ['F.Mask', 'B.Mask'] })
  const plane = (layer: string, holes: Vec2[][][]) => ({ layer, net: 1, polys: [box(1, 1, 39, 29)], holes, filled: true })
  const ring = (r: number) => Array.from({ length: 64 }, (_, i) => ({ x: 20 + r * Math.cos(i * Math.PI / 32), y: 15 + r * Math.sin(i * Math.PI / 32) }))
  const at = (r: number) => base({ footprints: [fp('H1', [hole(20, 15)])], zones: [plane('F.Cu', [[ring(r)]]), plane('B.Cu', [[ring(r)]])] })
  const bad = found(at(1.6), 'holeCu')
  ok(bad.length === 1 && bad[0].severity === 'error' && near(bad[0].value, 0.1) && /2 Lagen/.test(bad[0].text), 'Fläche 0,1 mm neben einer Bohrung ohne Hülse: eine Meldung für beide Lagen')
  ok(!found(at(1.75), 'holeCu').length, '0,25 mm reichen')
  const solid = base({ footprints: [fp('H1', [hole(20, 15)])], zones: [plane('F.Cu', [[]])] })
  ok(found(solid, 'holeCu').length === 1 && found(solid, 'holeCu')[0].value === 0, 'Bohrung mitten durch die Fläche: 0 mm')
  // Lage ohne Restring: zur Hülse verlangt der Fertiger mehr als die Netzregel (Via 0,2 mm)
  const b4 = (g: number, bare: boolean) => { const b = base({ copperLayers: ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu'], zones: [{ layer: 'In1.Cu', net: 1, polys: [box(20.15 + g, 5, 35, 25)], filled: true }], vias: [{ at: { x: 20, y: 15 }, d: 0.6, drill: 0.3, net: 2, ...(bare ? { bare: ['In1.Cu'] } : {}) }] }, { clearance: 0.1 }); return b }
  ok(found(b4(0.15, true), 'holeCu').length === 1 && !found(b4(0.21, true), 'holeCu').length && !found(b4(0.21, true), 'clearance').length && sev(b4(0.21, false), 'clearance') === 'error', 'Hülse ohne Ring: 0,15 mm zu nah, 0,21 mm genügen – mit Ring wäre das ein Abstandsfehler')
}

console.log('Sperrbereich und Sackloch')
{
  const at = (layer: string, span?: Via['span']) => base({ copperLayers: ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu'], pourCutouts: [{ layer, poly: box(8, 8, 12, 12), bans: ['via'] }], vias: [{ at: { x: 10, y: 10 }, d: 0.6, drill: 0.3, net: 2, ...(span ? { span } : {}) }] })
  ok(found(at('B.Cu'), 'keepout').length === 1 && found(at('*', ['F.Cu', 'In1.Cu']), 'keepout').length === 1 && found(at('In1.Cu', ['F.Cu', 'In1.Cu']), 'keepout').length === 1 && !found(at('B.Cu', ['F.Cu', 'In1.Cu']), 'keepout').length, 'Via-Verbot gilt auf den Lagen, durch die das Via geht')
}

console.log('Längenunterschied im Paar')
{
  const b = (skew?: number) => base({ footprints: [fp('J1', [pad('1', 5, 5, 4), pad('2', 5, 10, 5)]), fp('J2', [pad('1', 15, 5, 4), pad('2', 15.4, 10, 5)])], tracks: [tr(4, 5, 5, 15, 5), tr(5, 5, 10, 15.4, 10)] }, { diffPairs: [{ name: 'USB', p: 'USB_P', n: 'USB_N', gap: 0.2, ...(skew !== undefined ? { skew } : {}) }] })
  ok(skewLimit({ name: '', p: '', n: '', gap: 0.2 }) === 0.25 && skewLimit({ name: '', p: '', n: '', gap: 0.2, skew: 0 }) === 0, 'ohne Vorgabe 0,25 mm, eine Vorgabe von 0 bleibt 0')
  // Die beiden Bahnen liegen 5 mm auseinander; auch das wird gemeldet, hier geht es um den Längenunterschied
  const skew = (x: Board) => found(x, 'length').filter(v => /Unterschied/.test(v.text)), std = skew(b())
  ok(std.length === 1 && std[0].severity === 'warn' && /Unterschied 0,4 mm, Richtwert 0,25 mm/.test(std[0].text), 'nennt die Datei keine Grenze, heißt sie in der Meldung Richtwert – ' + std[0]?.text)
  ok(/erlaubt 0,1 mm/.test(skew(b(0.1))[0]?.text ?? '') && !skew(b(0.5)).length, 'mit Vorgabe: „erlaubt", und 0,5 mm gehen')
}

console.log('Regeln unter der Fertigungsgrenze')
{
  const b = base({}, { clearance: 0.05, edge: 0.1, classes: [{ name: 'Fein', nets: ['A'], clearance: 0.2, inner: 0.08, viaDrill: 0.1 }], diffPairs: [{ name: 'USB', p: 'USB_P', n: 'USB_N', gap: 0.09, width: 0.08 }], partClearance: { J1: 0.06, J2: 0.15 } })
  const l = rulesBelowFab(b.rules!, fabFor(b))
  ok(l.length === 7 && ['Grundregel: Abstand 0,05 mm', 'Kantenabstand 0,1 mm', 'Klasse Fein: Via-Bohrung 0,1 mm', 'Abstand innerhalb der Klasse 0,08 mm', 'Paar USB: Abstand 0,09 mm', 'Paar USB: Leiterbahnbreite 0,08 mm', 'Bauteil J1: Abstand 0,06 mm'].every(t => l.some(x => x.toLowerCase().includes(t.toLowerCase()))), `alle Stellen genannt: ${l.length}, z. B. „${l[4]}"`)
  ok(!rulesBelowFab(defaultRules(base()), fabFor(base())).length, 'Vorgaben liegen nie darunter')
  const std = rulesBelowFab({ ...defaultRules(base()), trackStd: 0.05, viaStd: { d: 0.2, drill: 0.1 }, holeToHole: 0.05, classes: [{ name: 'K', nets: ['A'], trackWidth: 0.05, trackStd: 0.05 }] }, fabFor(base()))
  ok(std.length === 4 && /Breite für neue Bahnen 0,05/.test(std[0]) && /Bohrung für neue Vias 0,1/.test(std[1]) && /Durchmesser für neue Vias 0,2/.test(std[2]) && /Klasse K: Leiterbahnbreite/.test(std[3]), `auch die Maße, mit denen neu verlegt wird, gleiche nur einmal: ${std.join(' | ')}`)
}

console.log('Regeln aus Dateien')
{
  const k: Board = { ...emptyBoard('Import', 40, 30), source: 'kicad', nets: ['', 'A'], tracks: [tr(1, 5, 5, 10, 5, 0.3), tr(1, 5, 7, 10, 7, 0.3), tr(1, 5, 9, 10, 9, 0.2)], vias: [{ at: { x: 5, y: 5 }, d: 0.8, drill: 0.4, net: 1 }] }
  const a = fileRules(k, { origin: 'Test' }), c = fileRules(k, { origin: 'Test', clearance: 0.12, trackWidth: 0.35, viaDia: 0.9, viaDrill: 0.45, trackStd: 0.5 })
  ok(a.clearance === 0.1 && a.trackWidth === 0.1 && a.trackStd === 0.3 && a.viaStd?.d === 0.8 && a.clearanceStd === 0.15 && a.origin === 'Test', 'Datei nennt nichts: geprüft gegen die Fertigungsgrenze, verlegt wie auf der Platine üblich')
  ok(c.clearance === 0.12 && c.clearanceStd === undefined && c.trackStd === 0.5 && c.viaStd === undefined, 'Datei nennt Maße: Übliches gilt nur, wo es nicht unter den Untergrenzen liegt')
  const zero = fileRules(k, { origin: 'Test', clearance: 0, trackWidth: 0, viaDrill: NaN })
  ok(zero.clearance === 0.1 && zero.trackWidth === 0.1 && zero.viaDrill === 0.15 && zero.clearanceStd === 0.15, 'Abstand 0 in der Datei heißt „nicht eingestellt", nicht „alles erlaubt"')
  const more = { ...k, vias: [...k.vias, ...[1, 2].map(i => ({ at: { x: 10 + i, y: 5 }, d: 0.5, drill: 0.25, net: 1 }))] }
  ok(usualSizes(k).via.d === 0.8 && usualSizes(more).via.d === 0.5, 'übliche Via-Größe folgt neuen Vias')

  const raw = { fab: 'gibt es nicht', clearance: 'x', trackWidth: -1, viaDrill: 0.3, viaDia: 0.6, edge: 0, mainsOvc: 7, viaStd: { d: 1 }, classes: [null, { name: 'A', nets: ['A', 5], clearance: 0.3, inner: 'y' }, { nets: 'kaputt' }], diffPairs: [{ name: 'x' }, { name: 'P', p: 'A', n: 'B', gap: 0.2, skew: 0, width: 'z' }], lengthGroups: [{ name: 'G', nets: ['A'] }, 7], partClearance: { J1: 0.1, J2: 'q' }, netColors: { A: '#ff0000', B: 'rot' } }
  const s = sanitizeRules(raw)!
  ok(s.clearance === undefined && s.trackWidth === undefined && s.edge === 0 && s.viaStd === undefined && s.mainsOvc === undefined && s.classes.length === 2 && s.classes[0].nets.join() === 'A' && s.classes[0].inner === undefined && s.classes[1].nets.length === 0, 'kaputte Regeln einer Projektdatei: Unbrauchbares fällt weg')
  ok(s.diffPairs!.length === 1 && s.diffPairs![0].skew === 0 && s.diffPairs![0].width === undefined && s.lengthGroups!.length === 1 && s.lengthGroups![0].tol === 1 && Object.keys(s.partClearance!).join() === 'J1' && Object.keys(s.netColors!).join() === 'A', 'Paare, Gruppen, Bauteilabstände und Farben ebenso')
  ok(sanitizeRules(null) === undefined && sanitizeRules([1]) === undefined, 'keine Regeln')
  const b = loadProject(saveProject({ ...base(), rules: raw as unknown as DesignRules })), r = rulesOf(b)
  ok(r.clearance === 0.15 && r.fab === 'jlc-2l-1oz' && r.classes.length === 2 && runDrc(b).errors === 0, 'Projekt mit kaputten Regeln lässt sich öffnen und prüfen, Fehlendes kommt aus den Vorgaben')
}

console.log('Vorgaben der Datei, die strenger sind als der Fertiger')
{
  const V = (x: number, d: number, drill: number, net = 1) => ({ at: { x, y: 10 }, d, drill, net }), two = { vias: [V(10, 0.5, 0.3), V(20, 0.5, 0.3), V(20.55, 0.5, 0.3)], tracks: [tr(2, 10.46, 5, 10.46, 20, 0.2)] }
  const free = base(two), own = base(two, { viaRing: 0.13, holeToHole: 0.3, holeToCopper: 0.25 })
  const holes = (b: Board) => runDrc(b).violations.filter(v => /^hole/i.test(v.kind) || /Bohr/.test(v.text))
  ok(!found(free, 'ring').length && !holes(free).length, 'nur Fertigungsgrenzen: Ring 0,1 mm, Bohrabstand 0,25 mm und 0,21 mm zur Bahn sind in Ordnung' + holes(free).map(v => ' – ' + v.text).join())
  const f = limitsOf(own.rules!, own), g = limitsOf({ ...own.rules!, viaRing: 0.01, holeToHole: 0.05, holeToCopper: undefined }, own), fab = fabFor(own)
  ok(f.viaRing === 0.13 && f.holeToHoleVia === 0.3 && f.holeToHolePad === 0.45 && f.viaToTrack === 0.25 && f.npthToTrack === 0.25 && f.pthToTrack === 0.28 && g.viaRing === fab.viaRing && g.holeToHoleVia === fab.holeToHoleVia, 'es gilt jeweils der größere Wert, nie weniger als beim Fertiger')
  ok(found(own, 'ring').length === 3 && found(own, 'ring')[0].limit === 0.13 && holes(own).some(v => near(v.value, 0.25) && v.limit === 0.3) && holes(own).some(v => v.limit === 0.25) && [...holes(own), ...found(own, 'ring')].every(v => v.severity === 'warn' && /Vorgabe der Datei/.test(v.text)) && found({ ...own, vias: [V(10, 0.38, 0.3)] }, 'ring')[0].severity === 'error', 'Regelprüfung meldet als Hinweis, was nur die Datei verlangt – Ring, Bohrabstand und Bohrung zu Kupfer: ' + holes(own).map(v => v.text).join(' | '))
  const cls = base({}, { viaStd: { d: 0.6, drill: 0.3 }, classes: [{ name: 'P', nets: ['A'], viaStd: { d: 1, drill: 0.5 } }] }), nr = netRules(cls)
  ok(nr[2].via.d === 1 && nr[2].via.drill === 0.5 && nr[3].via.d === 0.6 && nr[2].viaDia === cls.rules!.viaDia, 'Via der Netzklasse gilt für neue Bahnen, geprüft wird weiter gegen das Minimum')
  const s = sanitizeRules({ ...own.rules!, holeToHole: 'x', classes: [{ name: 'P', nets: ['A'], viaStd: { d: 0.3, drill: 0.5 } }] })!; ok(s.viaRing === 0.13 && s.holeToHole === undefined && s.classes[0].viaStd === undefined, 'unsinnige Werte fallen weg')
}

console.log('Sperrbereich eines Bauteils')
{
  const area = { layer: 'F.Cu', poly: box(12, 8, 18, 12), bans: ['part', 'track', 'pour'] as ('part' | 'track' | 'pour')[], part: 'U1' }
  const b = base({ footprints: [fp('U1', [pad('1', 10, 10, 1), pad('2', 13, 10, 2)]), fp('R1', [pad('1', 30, 10, 1)])], pourCutouts: [area, { ...area, part: undefined, bans: ['pour'], poly: box(1, 1, 2, 2) }] })
  const keep = (x: Board) => found(x, 'keepout').filter(v => /Bauteile/.test(v.text)).map(v => v.refs?.[0]).join()
  ok(keep(b) === '' && keep({ ...b, pourCutouts: [{ ...area, part: undefined }] }) === 'U1' && keep(moveFootprint(b, 1, { x: -14, y: 0 })) === 'R1', 'gilt nicht für das eigene Bauteil, für andere schon')
  const c0 = (x: Board) => x.pourCutouts!.find(c => c.part === 'U1')!, at = (x: Board) => { const p = c0(x).poly; return [Math.min(...p.map(q => q.x)), Math.min(...p.map(q => q.y)), Math.max(...p.map(q => q.x)), Math.max(...p.map(q => q.y))].map(v => +v.toFixed(3)).join() }
  ok(at(moveFootprint(b, 0, { x: 2, y: 3 })) === '14,11,20,15' && at(rotateFootprint(b, 0, 90)) === '8,2,12,8' && at(flipFootprint(b, 0)) === '2,8,8,12' && c0(flipFootprint(b, 0)).layer === 'B.Cu', 'zieht beim Schieben, Drehen und Wenden mit')
  ok(removeItems(b, [{ k: 'fp', i: 0 }]).pourCutouts!.length === 1 && removeItems(b, [{ k: 'fp', i: 1 }]).pourCutouts!.length === 2 && at(placeFootprint(b, b.footprints[0], { x: 30, y: 20 }, 0, 'U1')) === at(b), 'geht mit dem Bauteil, bleibt sonst stehen')
  // Nutzen: zweimal U1, jedes mit seinem Feld
  const p2 = { ...b, footprints: [...b.footprints, fp('U1', [pad('1', 10, 25, 1), pad('2', 13, 25, 2)])], pourCutouts: [area, { ...area, poly: box(12, 23, 18, 27) }] }, ys = (x: Board) => x.pourCutouts!.map(c => c.poly[0].y).join()
  ok(ys(moveFootprint(p2, 0, { x: 0, y: -2 })) === '6,23' && ys(moveFootprint(p2, 2, { x: 0, y: 1 })) === '8,24' && ys(removeItems(p2, [{ k: 'fp', i: 2 }])) === '8' && removeItems(p2, [{ k: 'fp', i: 0 }, { k: 'fp', i: 2 }]).pourCutouts!.length === 0, 'gleicher Bezeichner mehrmals (Nutzen): jedes Bauteil nimmt nur sein eigenes Feld mit')
}

console.log('Flächen: Bohrung mit eigenem Abstand, Kupfer ohne Netz, fremde Teilflächen')
{
  const hole = (clearance?: number) => fp('H1', [pad('', 20, 15, 0, { type: 'np_thru', shape: 'circle', size: { x: 3, y: 3 }, drill: { d: 3 }, layers: [], ...(clearance ? { clearance } : {}) })])
  const g = (c?: number) => gap(refillZones(base({ footprints: [hole(c)], pours: [pour(1)] })).board, { x: 20, y: 15 }) - 1.5
  ok(near(g(), 0.2, 0.012) && near(g(0.8), 0.8, 0.012), `unbeschichtete Bohrung: eigener Abstand des Pads gilt (${g(0.8).toFixed(3)} mm)`)
  const line = refillZones(base({ graphics: [{ layer: 'F.Cu', shape: { t: 'line', a: { x: 10, y: 15 }, b: { x: 30, y: 15 }, w: 0.4 } }], pours: [pour(1, { clearance: 0.15 })] }, { clearance: 0.3 })).board
  ok(near(gap(line, { x: 20, y: 15 }) - 0.2, 0.304, 0.006) && !found(line, 'clearance').length, 'Kupferzeichnung ohne Netz: Fläche hält den Abstand der Regeln, nicht nur ihren eigenen')
  // viele Teile weit weg ändern nichts; eine Fläche rechnet nur, was sie erreicht
  const far = fp('U1', Array.from({ length: 40 }, (_, i) => pad(String(i), 25 + (i % 8), 5 + Math.floor(i / 8) * 1.5, 2))), one = { pours: [pour(1, { outline: box(2, 2, 12, 12) })], footprints: [fp('R1', [pad('1', 6, 6, 1), pad('2', 11.5, 6, 2)])] }
  const p = refillZones(base(one)).board, q = refillZones(base({ ...one, footprints: [...one.footprints, far] })).board; ok(JSON.stringify(p.zones) === JSON.stringify(q.zones), 'entfernte Bauteile ändern die Füllung nicht')
  // Kupfer im Bereich: Teilflächen, Löcher und Rand von Hand gerechnet
  const z = { layer: 'F.Cu', net: 1, filled: true, polys: [box(0, 0, 10, 10), box(20, 0, 30, 10)], holes: [[box(4, 4, 6, 6), box(8, 8, 9, 9)], []] }
  ok(near(fillInside(z, box(3, 3, 7, 7), 0), 12, 1e-3) && near(fillInside(z, box(9, 0, 21, 10), 0), 20, 1e-3) && fillInside(z, box(12, 0, 18, 10)) === 0 && fillInside(z, box(4.2, 4.2, 5.8, 5.8)) === 0, 'Kupfer in einem Bereich: 12 mm², 20 mm² über zwei Teile, 0 daneben und im Loch')
}

console.log('Flächen: Ecken, Rundungen, Netzbrücke, Reihenfolge, Speicher')
{
  // Zwei Rechteckpads schräg gegenüber: Ecke zu Ecke 0,99 mm. Mit runden Ecken bleiben 0,99 − 2 · 0,304 = 0,38 mm Streifen,
  // mit spitzen wären es 0,7 − 2 · 0,304 = 0,09 mm in x und y – weniger als die Mindestbreite, der Streifen fiele weg.
  const two = refillZones(base({ footprints: [fp('U1', [pad('1', 10, 10, 2), pad('2', 11.7, 11.7, 3)])], pours: [pour(1, { clearance: 0.3 })] }, { clearance: 0.3 })).board
  ok(gap(two, { x: 10.85, y: 10.85 }) === 0 && near(gap(two, { x: 10.5, y: 10.5 }), 0.304, 0.004) && near(gap(two, { x: 9.5, y: 9.5 }), 0.304, 0.004) && near(gap(two, { x: 10, y: 9.5 }), 0.304, 0.002), `Abstand an der Pad-Ecke wie an der Kante (${gap(two, { x: 9.5, y: 9.5 }).toFixed(3)} mm)`)
  // Zwei Flächen nebeneinander: Die Sehnen in den gerundeten Ecken durften bisher bis zu 0,0026 mm in den Abstand reichen
  const turned = (deg: number) => [0, 90, 180, 270].map(d => (d + deg) * Math.PI / 180).map(t => ({ x: 15 + 4 * Math.cos(t), y: 15 + 4 * Math.sin(t) }))
  const worst = ([[0.15, 0.15], [0.2, 0.15], [0.2, 0.2], [0.5, 0.2], [0.3, 0.25]] as const).flatMap(([c, minWidth]) => [0, 20, 45].flatMap(deg => found(refillZones(base({ tracks: [tr(2, 14, 15, 16, 15, 0.7), tr(1, 2, 2, 4, 2)], pours: [pour(2, { outline: turned(deg), priority: 1, clearance: c, minWidth }), pour(1, { clearance: c, minWidth })] }, { clearance: c })).board, 'clearance').map(v => `${c}: ${v.value?.toFixed(4)}`)))
  ok(!worst.length, 'Fläche neben Fläche: Abstand bleibt trotz der Sehnen in den Rundungen eingehalten' + worst.map(w => ' – ' + w).join())

  // Netzbrücke: ein Kupferstreifen des Bauteils verbindet beide Pads
  const tie = (netTie: boolean, net: number) => refillZones(base({ footprints: [fp('NT1', [pad('1', 15, 15, 1), pad('2', 19, 15, 2)], { netTie, graphics: [{ layer: 'F.Cu', shape: { t: 'line', a: { x: 15, y: 15 }, b: { x: 19, y: 15 }, w: 0.5 } }] })], tracks: [tr(3, 30, 5, 32, 5)], pours: [pour(net, { connect: 'solid' })] })).board
  const at = { x: 16.5, y: 15 }
  ok(gap(tie(true, 1), at) === 0 && gap(tie(true, 3), at, 3) > 0.44 && gap(tie(false, 1), at) > 0.44 && !runDrc(tie(true, 1)).violations.some(v => v.kind === 'short' || v.kind === 'clearance'), 'Netzbrücke: Kupfer der Brücke gehört zu ihren Netzen, für andere Netze und gewöhnliche Zeichnungen bleibt der Abstand')

  // Die Datei nennt für die innere Fläche den späteren Platz, gefüllt ist aber sie: Reihenfolge aus den Füllungen
  const b = base({ tracks: [tr(2, 10, 10, 12, 10), tr(1, 2, 2, 4, 2)], pours: [pour(1, { priority: 5 }), pour(2, { priority: 1, outline: box(8, 8, 14, 14) }), pour(3, { layer: 'B.Cu', priority: 0 })] })
  const filled = refillZones({ ...b, pours: b.pours!.map((p, i) => ({ ...p, priority: i === 1 ? 9 : p.priority })) }).board.zones
  const o = orderByFills(b.pours!, filled), again = refillZones({ ...b, pours: o }).board, wrong = refillZones(b).board
  ok(o[1].priority > o[0].priority && gap(again, { x: 11, y: 12 }, 2) === 0 && gap(wrong, { x: 11, y: 12 }) === 0 && JSON.stringify(again.zones) === JSON.stringify(filled), 'Reihenfolge nach den gespeicherten Füllungen: Neufüllen verdrängt keine Fläche')
  ok(orderByFills(o, filled) === o && orderByFills(b.pours!, wrong.zones) === b.pours && orderByFills(b.pours!, []) === b.pours, 'passt die Reihenfolge oder fehlt eine Füllung, bleibt alles, wie es ist')

  // mehr Flächen als der Grundplatz im Speicher
  clearFillMemo()
  const many = base({ pours: Array.from({ length: 60 }, (_, i) => pour(1, { outline: box(1 + (i % 10) * 3.8, 1 + Math.floor(i / 10) * 4.5, 4 + (i % 10) * 3.8, 5 + Math.floor(i / 10) * 4.5) })) })
  const r1 = refillZones(many), r2 = refillZones(many); ok(r1.reused === 0 && r2.reused === 60 && JSON.stringify(r1.board.zones) === JSON.stringify(r2.board.zones), `60 Flächen: beim zweiten Mal kommt alles aus dem Speicher (${r2.reused})`)
}

console.log('Regelprüfung: Lagenwechsel ohne Via, Feld um ein Befestigungsloch')
{
  const ends = [fp('R1', [pad('1', 5, 5, 2)]), fp('R2', [pad('1', 20, 5, 2, { layers: ['B.Cu'] })])], back = tr(2, 10, 5, 20, 5, 0.2, 'B.Cu')
  const open = found(base({ footprints: ends, tracks: [tr(2, 5, 5, 10, 5), back] }), 'open'), apart = found(base({ footprints: ends, tracks: [tr(2, 5, 5, 6, 5), back] }), 'open')
  ok(open.length === 1 && /Lagenwechsel ohne Via/.test(open[0].text) && !/0 mm/.test(open[0].text) && apart.length === 1 && /4 mm nicht verbunden/.test(apart[0].text), 'zwei Enden übereinander auf verschiedenen Lagen: die Meldung sagt, was fehlt')
  const h = fp('H1', [pad('', 20, 15, 0, { type: 'np_thru', shape: 'circle', size: { x: 3, y: 3 }, drill: { d: 3 }, layers: [] })]), ring = { layer: 'F.Cu', poly: box(17, 12, 23, 18), bans: ['part'] as 'part'[] }
  const who = (x: Partial<Board>) => found(base({ pourCutouts: [ring], ...x }), 'keepout').map(v => v.refs?.[0]).join()
  ok(who({ footprints: [h] }) === '' && who({ footprints: [h, fp('R1', [pad('1', 22, 15, 2)])] }) === 'R1' && who({ footprints: [h], pourCutouts: [{ ...ring, poly: box(17, 12, 23, 20) }] }) === '' && who({ footprints: [h], pourCutouts: [{ ...ring, poly: box(18, 13, 38, 28) }] }) === 'H1', 'kleines Feld für den Schraubenkopf gilt für Bauteile, nicht für das Loch darin; ein großes Feld gilt auch für das Loch')
}

console.log('Texte, die sich nicht zeichnen lassen')
{
  const t = (layer: string, text: string, more = {}) => ({ layer, text, at: { x: 10, y: 10 }, rot: 0, size: 1.5, thickness: 0.2, mirror: false, ...more })
  const silk = found(base({ texts: [t('F.SilkS', '电源 5V'), t('F.SilkS', 'Größe 10 µF ±5 %')] }), 'silk')
  ok(silk.length === 1 && /Ein Text enthält Zeichen/.test(silk[0].text) && /电 源/.test(silk[0].text), 'Zeichen ohne Strichbild werden genannt – ' + silk[0]?.text)
  ok(!found(base({ texts: [t('F.SilkS', '电源', { glyphs: { text: '电源', polys: [box(0, 0, 1, 1)] } })] }), 'silk').length, 'mit Umrissen aus der Datei ist alles darstellbar')
  ok(found(base({ texts: [t('F.Cu', '电')] }), 'board').some(v => /auf Kupfer/.test(v.text)), 'auch auf Kupfer')
}

console.log('Lötstoppsteg nach Lackfarbe')
{
  // Pads mit 0,22 mm Abstand, Öffnung je 0,05 mm größer: Steg 0,12 mm – bei Grün erlaubt (0,10), bei Schwarz und Weiß nicht (0,13)
  const b = (mask?: string) => base({ footprints: [fp('U1', [pad('1', 10, 10, 1), pad('2', 11.22, 10, 2)])], maskExpansion: 0.05, ...(mask ? { look: { mask } } : {}) })
  ok(!found(b(), 'mask').length && !found(b('blue'), 'mask').length && ['black', 'white'].every(m => found(b(m), 'mask').length === 1), 'Steg 0,12 mm: bei Schwarz und Weiß gemeldet, sonst nicht')
}

console.log(failed ? `\n${failed} Prüfung(en) fehlgeschlagen` : '\nAbstandsregeln: alles in Ordnung')
process.exit(failed ? 1 : 0)
