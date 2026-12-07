// Skizze → Platine: Bohrungen, Kupferflächen, Sperrbereiche (verknüpft):  npx tsx tests/sketch-features.ts
import { importBoard } from '../src/core/importBoard'
import { demoKicadPcb } from '../src/core/demo'
import { addConstraint, addEntity, addPoint, emptySketch, type Sketch } from '../src/core/sketch/sketch'
import { addRect, plainSketch, profiles, projectBoard, sketchToOutline } from '../src/core/sketch/build'
import { addFeature, featTag, loopOf, removeFeature, syncFeatures } from '../src/core/sketch/features'
import { setDimInput, setParam } from '../src/core/sketch/params'
import { refillZones } from '../src/core/edit/pour'
import { runDrc } from '../src/core/drc'
import { pointInPoly } from '../src/core/geom'
import type { Board } from '../src/core/model'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const near = (a: number, b: number, t = 1e-6) => Math.abs(a - b) <= t

const demo = importBoard('Demo.kicad_pcb', new TextEncoder().encode(demoKicadPcb()))
const { minX, minY, maxX, maxY } = demo.bbox
const base = runDrc(demo)
const L = 'Edge.Cuts'
const put = (b: Board, s: Sketch): Board => syncFeatures({ ...b, sketches: { ...(b.sketches ?? {}), [L]: s } }).board

console.log('Bohrung aus Kreis')
// freie Stelle: Mitte unten zwischen den Bauteilen suchen wir nicht – Bohrung mittig oben am Rand
let s = emptySketch()
const c = addPoint(s, { x: (minX + maxX) / 2, y: minY + 3.5 }); s = c.sketch
const ce = addEntity(s, { t: 'circle', c: c.id, r: 1.6 }); s = ce.sketch
const r1 = addConstraint(s, { t: 'radius', e: ce.id, v: 1.6, show: 'd', off: { x: c.sketch.points[0].x + 4, y: minY + 1 } }); s = r1.sketch
const hf = addFeature(s, { kind: 'hole', ent: ce.id })
ok(hf.ok, 'Kreis als Bohrung verknüpft'); s = hf.sketch
let b = put(demo, s)
const hole = () => b.footprints.find(f => f.props.sketchFeat === featTag(L, 1))
ok(!!hole() && hole()!.pads[0].type === 'np_thru' && near(hole()!.pads[0].drill!.d, 3.2) && /^H\d+$/.test(hole()!.ref), `Bohrung ${hole()?.ref} Ø3,2 ohne Kupfer (NPTH)`)
ok(b.footprints.length === demo.footprints.length + 1, 'genau ein Bauteil dazugekommen')
// Durchmesser über Parameter treiben
let pr = setParam(b, -1, { name: 'loch', expr: '3,5' }); b = pr.board
pr = setDimInput(b, L, r1.id!, 'Ø loch'); b = syncFeatures(pr.board).board
ok(pr.ok && near(hole()!.pads[0].drill!.d, 3.5, 1e-6), 'Parameter loch = 3,5 → Bohrung Ø3,5')
const ref0 = hole()!.ref
b = syncFeatures(b).board
ok(hole()!.ref === ref0 && b.footprints.filter(f => f.props.sketchFeat).length === 1, 'erneutes Abgleichen: gleiche Bezeichnung, kein Doppel')
// durchkontaktiert mit GND
s = b.sketches![L]
s = addFeature(s, { kind: 'hole', ent: ce.id, plated: true, ring: 0.6, net: 'GND' }).sketch
b = put(b, s)
ok(hole()!.pads[0].type === 'thru' && near(hole()!.pads[0].size.x, 3.5 + 1.2, 1e-6) && b.nets[hole()!.pads[0].net] === 'GND' && s.features!.length === 1, 'umgestellt: durchkontaktiert, Ring 0,6, Netz GND (ersetzt, nicht doppelt)')
const drcH = runDrc(b)
ok(!drcH.violations.some(v => v.refs?.includes(hole()!.ref) && v.kind === 'outside'), 'Bohrung liegt auf der Platine')

console.log('Skizze als Umriss übernimmt die Bohrung nicht als Ausschnitt')
{
  let o = projectBoard(emptySketch(), demo, { outline: true, holes: false }).sketch
  o = { ...o, entities: o.entities.map(e => ({ ...e, proj: undefined })), points: o.points.map(p => ({ ...p, proj: undefined })) }
  const cp = addPoint(o, { x: (minX + maxX) / 2, y: (minY + maxY) / 2 }); o = cp.sketch
  const cc = addEntity(o, { t: 'circle', c: cp.id, r: 1.5 }); o = cc.sketch
  ok(sketchToOutline(demo, o).board.outline.length === demo.outline.length + 1, 'ohne Verknüpfung: Kreis wird Ausschnitt')
  o = addFeature(o, { kind: 'hole', ent: cc.id }).sketch
  ok(sketchToOutline(demo, o).board.outline.length === demo.outline.length, 'als Bohrung verknüpft: kein Ausschnitt')
  ok(plainSketch(o).entities.length === o.entities.length - 1, 'plainSketch lässt verknüpfte Elemente weg')
}

console.log('Kupferfläche aus Kontur')
{
  let p = emptySketch()
  const R = addRect(p, { x: minX + 2, y: maxY - 10 }, { x: minX + 22, y: maxY - 2 }); p = R.sketch
  ok(!!loopOf(p, R.ents) && profiles(p).loops.length === 1, 'Rechteck ist geschlossen')
  const pf = addFeature(p, { kind: 'pour', ents: R.ents, layer: 'B.Cu', net: 'GND' })
  ok(pf.ok, 'als GND-Fläche auf Kupfer unten'); p = pf.sketch
  let bb = put(demo, p)
  const pour = () => bb.pours!.find(q => q.sketch === featTag(L, 1))!
  ok(!!pour() && pour().layer === 'B.Cu' && bb.nets[pour().net] === 'GND' && bb.pours!.length === (demo.pours?.length ?? 0) + 1, 'Fläche angelegt')
  pour() // Einstellungen ändern und erneut abgleichen: bleiben erhalten
  bb = { ...bb, pours: bb.pours!.map(q => q.sketch ? { ...q, clearance: 0.5, priority: 3 } : q) }
  const w = p.constraints.length
  const dim = addConstraint(p, { t: 'distance', p: p.points[0].id, q: p.points[1].id, dir: 'h', v: 20, off: { x: minX + 12, y: maxY - 12 } }); p = dim.sketch
  const wider = setDimInput({ ...bb, sketches: { [L]: p } }, L, dim.id!, '30')
  bb = syncFeatures(wider.board).board
  const xs = pour().outline.map(q => q.x)
  ok(wider.ok && near(Math.max(...xs) - Math.min(...xs), 30, 1e-6) && pour().clearance === 0.5 && pour().priority === 3, 'Breite auf 30: Fläche folgt, eigene Einstellungen bleiben')
  ok(p.constraints.length === w + 1, '(Maß angelegt)')
  const filled = refillZones(bb).board
  const z = filled.zones.filter(zz => zz.pour !== undefined && filled.pours![zz.pour].sketch)
  ok(z.length > 0 && z.every(zz => zz.layer === 'B.Cu'), `Fläche gefüllt: ${z.length} Teilfläche(n) auf Kupfer unten`)
  const ps = removeFeature(bb.sketches![L], 1)
  ok(!syncFeatures({ ...bb, sketches: { [L]: ps } }).board.pours!.some(q => q.sketch), 'Verknüpfung gelöst: Fläche verschwindet')
  // offene Kontur
  const open = addRect(emptySketch(), { x: 0, y: 0 }, { x: 5, y: 5 })
  ok(!addFeature(open.sketch, { kind: 'pour', ents: open.ents.slice(0, 3), layer: 'F.Cu', net: 'GND' }).ok, 'offene Kontur: abgelehnt')
}

console.log('Sperrbereich')
{
  // über eine vorhandene Leiterbahn legen
  const t = demo.tracks.find(tr => tr.layer === 'F.Cu' && Math.hypot(tr.b.x - tr.a.x, tr.b.y - tr.a.y) > 3)!
  const m = { x: (t.a.x + t.b.x) / 2, y: (t.a.y + t.b.y) / 2 }
  let k = emptySketch()
  const R = addRect(k, { x: m.x - 1, y: m.y - 1 }, { x: m.x + 1, y: m.y + 1 }); k = R.sketch
  k = addFeature(k, { kind: 'keepout', ents: R.ents, layer: 'F.Cu' }).sketch
  const bk = put(demo, k)
  const cut = bk.pourCutouts!.find(q => q.sketch)!
  ok(!!cut && cut.keepout === true && pointInPoly(m.x, m.y, cut.poly), 'Sperrbereich auf Kupfer oben angelegt')
  const d = runDrc(bk)
  const kv = d.violations.filter(v => v.kind === 'keepout')
  ok(kv.length >= 1 && kv.some(v => v.text.includes(bk.nets[t.net])), `Regelprüfung meldet die Leiterbahn: „${kv[0]?.text}"`)
  ok(base.violations.filter(v => v.kind === 'keepout').length === 0, 'ohne Sperrbereich keine solche Meldung')
  // auf Kupfer unten: dieselbe Bahn stört nicht
  const k2 = addFeature(k, { kind: 'keepout', ents: R.ents, layer: 'B.Cu' }).sketch
  const bk2 = put(demo, k2)
  ok(!runDrc(bk2).violations.some(v => v.kind === 'keepout' && v.text.includes('Leiterbahn ' + bk2.nets[t.net]) && v.layer === 'F.Cu'), 'Sperrbereich nur unten: Bahn oben ist erlaubt')
}

console.log('Ohne Verknüpfungen bleibt die Platine unberührt')
ok(syncFeatures(demo).board === demo, 'syncFeatures ohne Features: dasselbe Objekt')

console.log(failed ? `\n${failed} Fehler` : '\nSkizze → Platine: alles in Ordnung')
if (failed) process.exit(1)
