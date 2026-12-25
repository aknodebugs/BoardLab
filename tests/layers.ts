// Lagenzahl wählen und ändern:  npx tsx tests/layers.ts
import { importBoard } from '../src/core/importBoard'
import { demoKicadPcb } from '../src/core/demo'
import { runDrc } from '../src/core/drc'
import { emptyBoard } from '../src/core/schematic/toBoard'
import { layerUse, planLayers, recommendLayers, setLayerCount, stackNames } from '../src/core/edit/layers'
import { routeAll } from '../src/core/edit/routeAll'
import { netRules } from '../src/core/rules'
import { checkLayout } from '../src/core/edit/copper'
import type { Board } from '../src/core/model'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const errors = (b: Board) => runDrc(b).violations.filter(v => v.severity === 'error')

const demo = importBoard('Demo.kicad_pcb', new TextEncoder().encode(demoKicadPcb()))
console.log('Grundlagen')
ok(stackNames(1).join() === 'F.Cu' && stackNames(4).join() === 'F.Cu,In1.Cu,In2.Cu,B.Cu' && stackNames(6).length === 6, 'Lagennamen 1/4/6')
ok(emptyBoard('x').copperLayers.length === 2, 'neues Projekt: 2 Lagen (Standard)')
const e4 = setLayerCount(emptyBoard('x'), { n: 4 })
ok(e4.ok && e4.board.copperLayers.join() === 'F.Cu,In1.Cu,In2.Cu,B.Cu' && e4.board.copperThickness['In1.Cu'] === 0.0175, 'leeres Projekt auf 4 Lagen, Innenlagen 0,5 oz')
ok(!setLayerCount(demo, { n: 3 }).ok, '3 Lagen abgelehnt')
ok(recommendLayers(demo).n >= 2 && recommendLayers(demo).reasons.length > 0, `Empfehlung Demo: ${recommendLayers(demo).n} Lagen – ${recommendLayers(demo).reasons[0]}`)

console.log('2 → 4 Lagen mit Flächen')
const p4 = planLayers(demo, { n: 4 })
ok(p4.ok && p4.added.join() === 'In1.Cu,In2.Cu' && p4.planes[0] === 'GND', `Vorschau: neu ${p4.added.join(', ')}, Flächen ${p4.planes.map(x => x || '–').join(' / ')}`)
ok(p4.price.after > p4.price.before, `Preis 5 Stück: ${p4.price.before} $ → ${p4.price.after} $`)
const r4 = setLayerCount(demo, { n: 4 })
const b4 = r4.board
ok(r4.ok && b4.copperLayers.length === 4 && b4.tracks.length === demo.tracks.length, '4 Lagen, alle Leiterbahnen bleiben')
const gnd = b4.nets.indexOf('GND')
ok(b4.pours!.some(p => p.layer === 'In1.Cu' && p.net === gnd) && b4.zones.some(z => z.layer === 'In1.Cu' && z.net === gnd), 'GND-Fläche auf Innenlage 1 angelegt und gefüllt')
ok(b4.footprints.flatMap(f => f.pads).filter(p => p.type === 'thru').every(p => p.layers.includes('In2.Cu')), 'bedrahtete Pads reichen durch alle Lagen')
const e0 = errors(demo).length, e4n = errors(b4)
ok(e4n.length <= e0, `Regelprüfung: ${e4n.length} Fehler (vorher ${e0})${e4n.length ? ' – ' + e4n[0].text : ''}`)

console.log('Innenlage mit Leiterbahn wieder entfernen')
// Bahn auf Innenlage 2 legen
const t0 = b4.tracks.find(t => t.layer === 'B.Cu')!
const withInner: Board = { ...b4, tracks: b4.tracks.map(t => t === t0 ? { ...t, layer: 'In2.Cu' } : t) }
ok(layerUse(withInner, 'In2.Cu').tracks === 1, 'Innenlage 2 hat eine Bahn')
const p2 = planLayers(withInner, { n: 2 })
ok(p2.ok && p2.removed.length === 2 && p2.use['In2.Cu'].tracks === 1, `Vorschau 4 → 2: fallen weg ${p2.removed.join(', ')}, In2.Cu: ${p2.use['In2.Cu'].tracks} Bahn, ${p2.use['In2.Cu'].pours} Fläche`)
const mv = setLayerCount(withInner, { n: 2, dispose: 'move' })
ok(mv.ok && mv.board.copperLayers.length === 2 && mv.board.tracks.length === demo.tracks.length && mv.board.tracks.every(t => t.layer === 'F.Cu' || t.layer === 'B.Cu'), `verschieben: ${mv.moved} Teile auf Außenlagen`)
{
  // Bahn eines fremden Netzes genau unter einer Bahn oben: nach oben verschieben ginge nur mit Kurzschluss
  const top = b4.tracks.find(t => t.layer === 'F.Cu' && t.net > 0)!
  const other = b4.nets.findIndex((n, i) => i > 0 && i !== top.net && n !== 'GND')
  const blocked: Board = { ...b4, tracks: [...b4.tracks, { ...top, layer: 'In2.Cu', net: other }] }
  const r = setLayerCount(blocked, { n: 2, dispose: 'move', moveTo: 'F.Cu' })
  ok(r.ok && r.reroute.includes(other) && !r.board.tracks.some(t => t.net === other && t.layer === 'F.Cu' && t.a.x === top.a.x && t.a.y === top.a.y), `kein Platz oben: Bahn von ${b4.nets[other]} wird nicht hingelegt, sondern zum Neuverlegen gemeldet`)
}
ok(!mv.board.zones.some(z => z.layer.startsWith('In')) && !mv.board.footprints.some(f => f.pads.some(p => p.layers.some(l => l.startsWith('In')))), 'keine Reste von Innenlagen')
const del = setLayerCount(withInner, { n: 2, dispose: 'delete' })
ok(del.ok && del.board.tracks.length === demo.tracks.length - 1 && del.reroute.includes(t0.net), `löschen: Netz ${demo.nets[t0.net]} zum Neuverlegen gemeldet`)
const nr = netRules(del.board)
const rr = routeAll(del.board, { width: n => nr[n].trackWidth, via: { d: 0.6, drill: 0.3 }, nets: del.reroute })
ok(checkLayout(rr.board).openNets <= checkLayout(demo).openNets, `neu verlegt: ${checkLayout(rr.board).openNets} Netze offen`)

console.log('Bestimmte Innenlage entfernen und Nummerierung')
const b6 = setLayerCount(demo, { n: 6 }).board
ok(b6.copperLayers.length === 6, '6 Lagen')
const marked: Board = { ...b6, tracks: b6.tracks.map(t => t === b6.tracks.find(x => x.layer === 'B.Cu') ? { ...t, layer: 'In4.Cu' } : t) }
const r64 = setLayerCount(marked, { n: 4, remove: ['In2.Cu', 'In3.Cu'] })
ok(r64.ok && r64.map['In4.Cu'] === 'In2.Cu' && r64.board.tracks.some(t => t.layer === 'In2.Cu'), 'In4 wird zu In2 (lückenlos), ihre Bahn bleibt')
ok(!planLayers(b6, { n: 4, remove: ['In1.Cu'] }).ok, 'zu wenige Lagen zum Entfernen: abgelehnt')
ok(!planLayers(demo, { n: 2, remove: ['F.Cu'] }).ok, 'Kupfer oben bleibt immer')

console.log('1 Lage')
const onBottom = demo.footprints.some(f => f.pads.some(p => p.type === 'smd' && p.layers.includes('B.Cu')))
const p1 = planLayers(demo, { n: 1 })
ok(onBottom ? !p1.ok : p1.ok, onBottom ? `abgelehnt: ${p1.why}` : 'möglich')
const simple = setLayerCount({ ...demo, footprints: demo.footprints.filter(f => !f.pads.some(p => p.type === 'smd' && p.layers.includes('B.Cu'))) }, { n: 1, dispose: 'delete' })
ok(simple.ok && simple.board.copperLayers.join() === 'F.Cu' && simple.board.vias.length === 0 && simple.board.tracks.every(t => t.layer === 'F.Cu'), `1 Lage: ${simple.deleted} gelöscht, ${simple.viasRemoved} Vias entfernt`)

console.log('Lagen wegnehmen: importierte Füllungen, Bögen, Bohrungen ohne Kupfer')
{
  // Import ohne Flächenvorgabe: Innenlage 1 ganz mit GND gefüllt, Innenlage 2 ganz mit einem anderen Netz
  const full = demo.outline[0], other = b4.nets.findIndex((n, i) => i > 0 && i !== gnd && b4.footprints.flatMap(f => f.pads).filter(p => p.net === i).length > 2)
  const imp: Board = { ...b4, pours: (b4.pours ?? []).filter(p => !p.layer.startsWith('In')), zones: [...b4.zones.filter(z => !z.layer.startsWith('In')), { layer: 'In1.Cu', net: gnd, polys: [full], filled: true }, { layer: 'In2.Cu', net: other, polys: [full], filled: true }] }
  const shorts = (b: Board) => checkLayout(b).clashes.filter(c => c.short).length
  const r = setLayerCount(imp, { n: 2, dispose: 'move' })
  ok(r.ok && shorts(r.board) === shorts(demo) && !r.board.zones.some(z => z.pour === undefined && z.polys.some(p => p === full)), `ganzflächige Innenlagen landen nicht auf den Außenlagen (${shorts(r.board)} Kurzschlüsse, vorher ${shorts(demo)})`)
  const m = setLayerCount(imp, { n: 2, dispose: 'move', moveTo: 'B.Cu' })
  ok(m.ok && shorts(m.board) === shorts(demo) && m.board.zones.every(z => z.pour !== undefined || !!z.tear), 'mit Ziellage: als Fläche mit Regeln übernommen und um fremdes Kupfer herum gefüllt')
  // Netz, das nur über die Innenlage verbunden war, wird zum Verlegen gemeldet
  const only: Board = { ...imp, tracks: imp.tracks.filter(t => t.net !== other) }
  const thruOnly: Board = { ...only, footprints: only.footprints.map(f => ({ ...f, pads: f.pads.map(p => p.net === other ? { ...p, type: 'thru' as const, drill: { d: 0.4 }, layers: [...only.copperLayers, 'F.Mask', 'B.Mask'] } : p) })) }
  ok(!checkLayout(thruOnly).airwires.some(a => a.net === other) && setLayerCount(thruOnly, { n: 2 }).reroute.includes(other), `Netz ${b4.nets[other]} hing nur an der Innenlage: wird zum Verlegen gemeldet`)

  // Bogen auf der Innenlage, dessen Bauch über ein fremdes Pad auf F.Cu läuft – die Sehnen gingen daran vorbei
  const e0b = emptyBoard('Bogen'), box = [{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 40 }, { x: 0, y: 40 }], R = 15, c = { x: 30, y: 30 }
  const on = (deg: number) => ({ x: c.x + R * Math.cos(deg * Math.PI / 180), y: c.y - R * Math.sin(deg * Math.PI / 180) })
  const pt = on(135)
  const pad = { num: '1', type: 'smd' as const, shape: 'rect' as const, at: pt, local: { x: 0, y: 0 }, rot: 0, rratio: 0, size: { x: 0.5, y: 0.5 }, layers: ['F.Cu'], net: 2 }
  const fp = { ref: 'U1', value: '', lib: 'T:P', at: pt, rot: 0, side: 'top' as const, pads: [pad], graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: false }
  const hole = { ...pad, num: '', type: 'np_thru' as const, at: { x: 5, y: 5 }, drill: { d: 3 }, size: { x: 3, y: 3 }, layers: ['F.Mask', 'B.Mask'], net: 0 }
  const arcB: Board = { ...setLayerCount({ ...e0b, outline: [box], bbox: { minX: 0, minY: 0, maxX: 60, maxY: 40 }, nets: ['', 'A', 'B'] }, { n: 4 }).board, footprints: [fp, { ...fp, ref: 'H1', at: hole.at, pads: [hole] }], tracks: [{ layer: 'In1.Cu', a: on(180), m: on(90), b: on(0), w: 0.25, net: 1 }] }
  const ar = setLayerCount(arcB, { n: 2, dispose: 'move', moveTo: 'F.Cu' })
  ok(ar.ok && ar.reroute.includes(1) && !ar.board.tracks.length, 'Bogenbauch läuft über ein fremdes Pad: nicht verschoben, zum Verlegen gemeldet')
  ok(ar.board.footprints[1].pads[0].layers.join() === 'F.Mask,B.Mask', 'Befestigungsloch ohne Kupfer bekommt keine Kupferlagen')
}

console.log(failed ? `\n${failed} Fehler` : '\nLagen: alles in Ordnung')
if (failed) process.exit(1)
