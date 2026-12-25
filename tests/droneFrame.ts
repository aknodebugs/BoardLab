// Platine als Drohnenrahmen: Umriss mit Armen, vier gleiche Motorgruppen, Antenne frei, Akkufläche bis in die Arme:  npx tsx tests/droneFrame.ts
import { motorSize } from '../src/core/design/frame'
import { partBoxes } from '../src/core/design/layout/geo'
import { hasArms } from '../src/core/design/layout/keep'
import { boxInOutline } from '../src/core/design/place'
import { runDrc } from '../src/core/drc'
import { ipc2221Width } from '../src/core/checks'
import { freeWidthNet } from '../src/core/edit/pour'
import { padOutline, polyArea, rotate } from '../src/core/geom'
import { findPowerStage, pathText } from '../src/core/design/powerStage'
import { inLine, spreadPaths, stagePaths } from '../src/core/design/spreadPaths'
import { refillZones } from '../src/core/edit/pour'
import type { Board } from '../src/core/model'
import { Session } from '../src/mcp/session'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }

console.log('Motordurchmesser aus dem Wunsch')
ok(motorSize('Drohne mit 8520 Motoren') === 8.5 && motorSize('Motoren 7x16, Baugröße 716') === 7 && motorSize('6 mm Motoren') === 6 && motorSize('kleine Drohne 90 mm mit ESP32') === null, 'Baugröße und Maß erkannt, sonst nichts erfunden')

console.log('Rahmen bauen')
const s = new Session(), text = 'Platine für eine kleine Drohne mit ESP32-S3', p = s.planDesign({ text }) as unknown as { open_questions?: { field: string; options?: string[] }[] }, answers: Record<string, string> = {}
for (const q of p.open_questions ?? []) if (q.options?.length) answers[q.field] = q.options[0]
const r = s.buildDesign({ text, approval: 'decide', answers, route: false }) as unknown as { coverage: { open: string[] }; assumptions: string[] }
const b = s.board!, c = { x: 45, y: 45 }
ok(hasArms(b) && b.outline.length === 5 && Math.abs(b.bbox.maxX - b.bbox.minX - 90) < 0.1, 'vier Arme, vier Motorlöcher, 90 mm außen')
ok(b.outline.slice(1).every(l => Math.abs(2 * Math.sqrt(Math.abs(polyArea(l)) / Math.PI) - 7.2) < 0.05), 'Halter für Motoren mit 7 mm Durchmesser')
ok(!r.coverage.open.some(x => /Ausleger|Umriss/.test(x)) && r.assumptions.some(x => /7 mm Durchmesser \(nicht genannt/.test(x)), 'nichts offen, der angenommene Durchmesser steht bei den Annahmen')

const out = [1, 2, 3, 4].map(n => b.nets.findIndex(x => x === `M${n}_N` || x.endsWith(`/M${n}_N`))), groups = out.map(n => b.footprints.filter(f => /^[JDQ]\d/.test(f.ref) && f.pads.some(q => q.net === n)))
ok(groups.every(g => g.length === 3), 'je Motor Stecker, Diode und MOSFET')
/** Lage relativ zur Mitte, auf den ersten Arm zurückgedreht */
const sig = groups.map((g, k) => [0, 90, 180, 270].map(d => g.map(f => { const q = rotate({ x: f.at.x - c.x, y: f.at.y - c.y }, d); return `${f.ref[0]} ${q.x.toFixed(1)} ${q.y.toFixed(1)}` }).sort().join('|')).filter(x => k === 0 || x).sort()[0])
ok(new Set(sig).size === 1, 'alle vier Gruppen sind dieselbe, nur gedreht')
const far = b.footprints.filter(f => f.pads.length && !/WROOM|RF_Module/.test(f.lib + (f.props.FootprintId ?? ''))).filter(f => !partBoxes(f).rects.every(x => boxInOutline(x.map((v, i) => v + (i < 2 ? 0.05 : -0.05)) as [number, number, number, number], b.outline)) && f.pads.some(q => !boxInOutline([q.at.x - 0.1, q.at.y - 0.1, q.at.x + 0.1, q.at.y + 0.1], b.outline))).map(f => f.ref)
ok(!far.length, `alle Pads liegen auf der Platine ${far.join(', ')}`)
const err = runDrc(b).violations.filter(v => v.severity === 'error' && v.kind !== 'open').map(v => v.text)
ok(!err.length, `keine Regelfehler ${err.slice(0, 4).join('; ')}`)
const imu = b.footprints.find(f => /LSM6/.test(f.value))!
ok(Math.abs(imu.at.x - c.x) < 0.2 && Math.abs(imu.at.y - c.y) < 1.5 && imu.rot % 90 === 0, 'Lagesensor waagerecht in der Mitte')

console.log('Strom in die Arme')
{
  const jack = groups.map(g => g.find(f => f.ref[0] === 'J')!), bus = jack[0].pads.map(q => q.net).find(n => n > 0 && n !== out[0])!, guard = b.footprints.find(f => /^Q\d/.test(f.ref) && !groups.flat().includes(f) && f.pads.some(q => q.net === bus))!
  const pads = (f: typeof guard) => f.pads.filter(q => q.net === bus).map(padOutline), all = b.footprints.flatMap(pads), w = jack.map(j => freeWidthNet(b, bus, 'F.Cu', all, pads(guard), pads(j))), need = ipc2221Width(1.9, 0.035)
  ok(w.every(x => x >= need), `Akkufläche vom Verpolschutz bis zu jedem Motor breit genug: ${w.map(x => x.toFixed(1)).join(', ')} mm, nötig ${need.toFixed(2)} mm`)
  ok(groups.every(g => { const q = g.find(f => f.ref[0] === 'Q')!; return b.vias.filter(v => /GND/.test(b.nets[v.net]) && Math.hypot(v.at.x - q.at.x, v.at.y - q.at.y) < 5).length >= 3 }), 'Rückstrom: mindestens drei Masse-Vias am MOSFET')
}
console.log('Strompfade gerechnet')
{
  const st = findPowerStage(b)!, mine = (x: Board) => stagePaths(x, st).filter(p => !/→ U\d/.test(p.name)), good = mine(b), bus = st.bus, guard = b.footprints.find(f => f.ref === st.feed!.refs[0])!
  ok(!inLine(b, st), 'die Motoren stehen nicht als Reihe an einer Kante')
  ok(good.length >= 8 && good.every(x => x.ok) && good.some(x => /Klemme/.test(x.name)) && good.some(x => /Masse/.test(x.name)), `Hinweg, Rückweg und Schalter tragen den Strom ${good.filter(x => !x.ok).map(pathText).join('; ')}`)
  const jack = b.footprints.filter(f => f.ref[0] === 'J' && f.pads.some(q => q.net === bus)), sum = spreadPaths(b, st)
  ok(!sum.failed.length && sum.flows.nets.has(bus), 'Verteilung für Akku und Masse gelöst')
  // eine fremde Bahn quer über den Arm bis auf einen Steg von rund 0,5 mm: muss auffallen, mit dem Strom dieses einen Arms (2 A, am Steg rasterbedingt bis rund 40 % zu hoch) statt der 8,5 A des Akkus
  const j = jack.sort((p, q) => p.at.x + p.at.y - q.at.x - q.at.y)[0], arm = b.pourCutouts!.filter(k => k.bans?.join() === 'track,via').map(k => k.poly).filter(k => k.length === 4 && k.every(p => p.x < c.x - 15 && p.y < c.y - 15)).sort((p, q) => Math.abs(polyArea(q)) - Math.abs(polyArea(p)))[0]
  const mid = { x: arm.reduce((s, p) => s + p.x, 0) / 4, y: arm.reduce((s, p) => s + p.y, 0) / 4 }, cut = (from: number) => refillZones({ ...b, tracks: [...b.tracks, { a: { x: mid.x + from / Math.SQRT2, y: mid.y - from / Math.SQRT2 }, b: { x: mid.x - 5.75 / Math.SQRT2, y: mid.y + 5.75 / Math.SQRT2 }, w: 0.2, layer: 'F.Cu', net: 0 }] }).board
  const bad = mine(cut(3)).filter(x => !x.ok), wide = mine(cut(1)).filter(x => !x.ok)
  ok(bad.length > 0 && bad.every(x => x.net === b.nets[bus] && x.amps > 1.4 && x.amps < 3.2), `Engstelle am Arm von ${j.ref} gefunden: ${bad.map(pathText).join('; ')}`)
  ok(!wide.length, 'kürzere Bahn an derselben Stelle: Steg von 1,6 mm genügt')
  ok(guard.pads.some(q => q.net === st.feed!.raw), 'Einspeisung läuft über den Verpolschutz')
}

console.log(failed ? `\n${failed} Fehler` : '\nDrohnenrahmen: alles in Ordnung')
process.exit(failed ? 1 : 0)
