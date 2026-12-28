// Zapfenlöcher einer Buchse aus dem Katalog: Die Bauform bringt sie mit, gebohrt wird nach dem Umriss – sie müssen beim Setzen hinein.
//   npx tsx tests/zapfen.ts
import { addPartLoops, partLoops } from '../src/core/contour'
import { runDrc } from '../src/core/drc'
import { moveFootprint, placeFootprint, removeItems } from '../src/core/edit/edit'
import { roundCuts } from '../src/core/export/roundHoles'
import { circlePoints } from '../src/core/geom'
import { swapFootprint } from '../src/core/schematic/eco'
import { emptyBoard } from '../src/core/schematic/toBoard'
import type { Footprint, Vec2 } from '../src/core/model'
import { Bau } from './golden/kit'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : '  FEHLER  '}${m}`); if (!c) failed++ }
const kit = new Bau('Zapfen', 60, 40); kit.put('USBC', 'J1', 0, 0, 'GND VBUS CC1 DP DM - VBUS GND CC2 DP DM - GND')
const f0 = kit.fp('J1'), peg = (x: number, y: number) => circlePoints({ x: f0.at.x + x, y: f0.at.y + y }, 0.35, 40)
const src: Footprint = { ...f0, graphics: [...f0.graphics, ...[peg(-2.89, -2.6), peg(2.89, -2.6)].map(pts => ({ layer: 'Edge.Cuts', shape: { t: 'poly' as const, pts, w: 0.05, fill: false } })),
  { layer: 'Edge.Cuts', shape: { t: 'line' as const, a: { x: f0.at.x - 5, y: f0.at.y + 4 }, b: { x: f0.at.x + 5, y: f0.at.y + 4 }, w: 0.1 } }] }
const mid = (l: Vec2[]) => ({ x: l.reduce((s, p) => s + p.x, 0) / l.length, y: l.reduce((s, p) => s + p.y, 0) / l.length })
let b = placeFootprint(emptyBoard('Zapfen', 60, 40), src, { x: 30, y: 20 }, 90, 'J1')
ok(b.outline.length === 3 && partLoops(b, b.footprints[0]).length === 2, 'neu gesetzte Buchse: beide Zapfenlöcher stehen im Umriss, die offene Kantenlinie nicht')
ok(roundCuts(b).length === 2 && roundCuts(b).every(c => Math.abs(c.d - 0.7) < 0.02), 'und kommen als Bohrung ohne Hülse in die Fertigungsdaten')
const was = mid(b.outline[1]); b = moveFootprint(b, 0, { x: 5, y: -3 }); const now = mid(b.outline[1])
ok(Math.abs(now.x - was.x - 5) < 1e-6 && Math.abs(now.y - was.y + 3) < 1e-6, 'beim Verschieben wandern sie mit')
const far = moveFootprint(b, 0, { x: 80, y: 0 }); ok(!runDrc(far).violations.some(v => /zweiter Umriss|weitere Umrisse/.test(v.text)), 'Buchse noch neben der Platine: ihre Löcher gelten nicht als zweite Platine')
const swapped = swapFootprint(b, 'J1', 'LCSC:C1', src); ok(swapped.outline.length === 3 && partLoops(swapped, swapped.footprints[0]).length === 2, 'Bauform getauscht: alte Löcher weg, neue da')
ok(swapFootprint(b, 'J1', 'Eigene:Ohne', { ...src, graphics: [] }).outline.length === 1, 'Tausch gegen eine Bauform ohne Zapfen: keine Löcher bleiben zurück')
ok(removeItems(b, [{ k: 'fp', i: 0 }]).outline.length === 1, 'Buchse gelöscht: Löcher weg')
ok(addPartLoops(b.outline, b.footprints[0]) === b.outline, 'schon vorhandene Löcher entstehen nicht doppelt')
const old = { ...b, outline: b.outline.slice(0, 1) }
ok(runDrc(old).violations.some(v => v.severity === 'error' && /J1: 2 Löcher der Bauform fehlen im Umriss/.test(v.text)) && !runDrc(b).violations.some(v => /der Bauform fehl/.test(v.text)), 'Projekt aus einer älteren Fassung ohne die Löcher: Fehler, sonst still')
console.log(failed ? `\n${failed} Fehler` : '\nalles in Ordnung'); process.exit(failed ? 1 : 0)
