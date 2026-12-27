// Anordnen auf festem Umriss: Stecker bleiben bündig an der Kante, nichts landet neben der Platine, und was ein Bauteil in die Platine
// schneidet (Zapfenlöcher einer USB-Buchse), wandert mit ihm.  Start: npx tsx tests/randstecker.ts
import { layoutVariants } from '../src/core/design/layout'
import { bareOutline, partLoops } from '../src/core/contour'
import { flipFootprint, moveFootprint, removeItems, rotateFootprint, roundedOutline } from '../src/core/edit/edit'
import { partBoxes } from '../src/core/design/layout/geo'
import { boxInOutline } from '../src/core/design/place'
import { circlePoints, rotate } from '../src/core/geom'
import { isRectBoard, setBoardRect } from '../src/core/schematic/toBoard'
import { otherChanges } from '../src/core/easyeda/wechsel'
import type { Board, Vec2 } from '../src/core/model'
import { candidates } from '../src/mcp/layout'
import { Bau } from './golden/kit'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : '  FEHLER  '}${m}`); if (!c) failed++ }
const mid = (l: Vec2[]): Vec2 => ({ x: l.reduce((s, p) => s + p.x, 0) / l.length, y: l.reduce((s, p) => s + p.y, 0) / l.length })
const PEG = [{ x: -2.89, y: -2.6 }, { x: 2.89, y: -2.6 }]
/** Buchse mit zwei Zapfenlöchern, wie sie aus einer eingelesenen Datei kommt: auf Edge.Cuts der Bauform gezeichnet und im Umriss */
function muster(w: number, h: number, corner: number): Board {
  const m = new Bau('Rand', w, h)
  m.put('USBC', 'J1', w / 2, h / 2, 'GND VBUS CC1 DP DM - VBUS GND CC2 DP DM - GND').put('LDO', 'U1', w / 3, h / 3, 'GND 3V3 VBUS').put('C=10u', 'C1', 4, 4, 'VBUS GND').put('C=10u', 'C2', 8, 4, '3V3 GND').put('R=5k1', 'R1', 4, 8, 'CC1 GND').put('R=5k1', 'R2', 8, 8, 'CC2 GND').put('ST4', 'J2', w - 8, 6, 'GND 3V3 DP DM')
  const f = m.fp('J1'), i = m.b.footprints.indexOf(f), cut = PEG.map(p => circlePoints(p, 0.3, 40))
  m.b.footprints[i] = { ...f, graphics: [...f.graphics, ...cut.map(l => ({ layer: 'Edge.Cuts', shape: { t: 'poly' as const, pts: l.map(p => ({ x: p.x + f.at.x, y: p.y + f.at.y })), w: 0, fill: true } }))], localGraphics: [...f.localGraphics, ...cut.map(l => ({ layer: 'Edge.Cuts', shape: { t: 'poly' as const, pts: l, w: 0, fill: true } }))] }
  return { ...m.b, outline: [corner ? roundedOutline(0, 0, w, h, corner) : m.b.outline[0], ...cut.map(l => l.map(p => ({ x: p.x + f.at.x, y: p.y + f.at.y })))] }
}
const j1 = (b: Board) => b.footprints.find(f => f.ref === 'J1')!, at = (b: Board) => b.footprints.findIndex(f => f.ref === 'J1')
/** liegen die Löcher im Umriss dort, wo die Bauform sie hat? */
const pegs = (b: Board) => { const f = j1(b), s = f.side === 'bottom' ? -1 : 1, want = PEG.map(p => { const r = rotate({ x: p.x, y: p.y * s }, f.rot); return { x: f.at.x + r.x, y: f.at.y + r.y } }), have = b.outline.slice(1).map(mid); return have.length === 2 && want.every(p => have.some(q => Math.hypot(p.x - q.x, p.y - q.y) < 0.02)) }

console.log('Löcher eines Bauteils')
{
  const b = muster(40, 30, 3), i = at(b)
  ok(partLoops(b, j1(b)).length === 2 && bareOutline(b).length === 1 && pegs(b), 'Zapfenlöcher gehören zur Buchse')
  ok(pegs(moveFootprint(b, i, { x: 6, y: -3 })) && pegs(rotateFootprint(b, i, 90)) && pegs(flipFootprint(rotateFootprint(b, i, 30), i)), 'Verschieben, Drehen und Wenden nehmen sie mit')
  ok(removeItems(b, [{ k: 'fp', i }]).outline.length === 1, 'Löschen entfernt sie')
  const own = { ...b, outline: [...b.outline, [{ x: 30, y: 20 }, { x: 34, y: 20 }, { x: 34, y: 24 }, { x: 30, y: 24 }]] }
  ok(moveFootprint(own, i, { x: 2, y: 0 }).outline[3] === own.outline[3] && bareOutline(own).length === 2, 'ein Ausschnitt der Platine bleibt, wo er ist')
  const r = muster(40, 30, 0)
  ok(isRectBoard(r) && setBoardRect(r, 50, 40).outline.length === 3, 'Rechteck bleibt Rechteck, neue Größe behält die Löcher der Buchse')
}

{
  const b = muster(40, 30, 3), n = moveFootprint(b, at(b), { x: 6, y: 0 })
  ok(!otherChanges(n, b).length && otherChanges({ ...b, outline: b.outline.slice(0, 1) }, { ...b, outline: [...b.outline, PEG.concat({ x: 0, y: 0 })] }).join().includes('Ausschnitt'), 'Rückweg nach EasyEDA: Die gewanderten Löcher gelten nicht als fremder Ausschnitt, eigene Ausschnitte schon')
}

console.log('Anordnen')
const inside = (b: Board) => { const edge = bareOutline(b); return b.footprints.filter(f => !partBoxes(f).rects.every(r => boxInOutline(r, edge))).map(f => f.ref) }
/** Abstand der Steckseite zur nächsten geraden Kante */
const flush = (b: Board) => { const r = partBoxes(j1(b)), m = r.mouth!, u = r.rects[0], bb = b.bbox; return Math.abs(m === 'left' ? u[0] - bb.minX : m === 'right' ? bb.maxX - u[2] : m === 'top' ? u[1] - bb.minY : bb.maxY - u[3]) }
const follow = (_: Board, b: Board) => b
for (const [name, corner] of [['Rechteck', 0], ['abgerundete Ecken', 4]] as const) {
  const l = candidates(muster(34, 26, corner), { fit: false, all: true }, { variants: 2, follow })[0]
  ok(l.clean && !l.outside.length && !inside(l.board).length && pegs(l.board), `${name}: sauber angeordnet, nichts daneben, Löcher unter der Buchse ${l.outside.join()} ${l.overlaps?.join() ?? ''}`)
  ok(flush(l.board) < 0.3, `${name}: Buchse bündig an der Kante (${flush(l.board).toFixed(2)} mm)`)
}
{
  const rund = muster(40, 40, 0), kreis = { ...rund, outline: [circlePoints({ x: 20, y: 20 }, 20, 180), ...rund.outline.slice(1)] }, l = candidates(kreis, { all: true }, { variants: 2, follow })[0]
  ok(!l.outside.length && !inside(l.board).length && pegs(l.board) && l.board.outline[0].length === 180, `runde Platine: Umriss bleibt, nichts daneben ${l.outside.join()}`)
  // eigener Ausschnitt in einer rechteckigen Platine: Ohne ausdrücklichen Wunsch ersetzt ihn kein neues Rechteck
  const cut = muster(44, 34, 0), k = [{ x: 18, y: 14 }, { x: 26, y: 14 }, { x: 26, y: 20 }, { x: 18, y: 20 }], c = candidates({ ...cut, outline: [...cut.outline, k] }, { all: true }, { variants: 2, follow })[0]
  ok(bareOutline(c.board).length === 2 && !inside(c.board).length, 'Ausschnitt der Platine bleibt und bleibt frei')
}
{
  // viel zu klein: Es liegt etwas übereinander, das steht da; daneben liegt nichts
  const l = layoutVariants(muster(17, 14, 1), { fit: false, variants: 2 })[0]
  ok(!l.clean && !!l.overlaps?.length && !l.outside.length && !inside(l.board).length, `zu kleine Platine: Überdeckung gemeldet (${l.overlaps?.slice(0, 3).join(', ')}), nichts neben der Platine ${l.outside.join()}`)
}
console.log(failed ? `\n${failed} Fehler` : '\nalles in Ordnung'); process.exit(failed ? 1 : 0)
