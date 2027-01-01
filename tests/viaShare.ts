// Strom je Via aus dem Widerstandsnetz: Reihe und Parallelschaltung werden unterschieden, Diode im Durchlauf, Flächen, Verstärken
import { trackLoads, viaCurrent } from '../src/core/current/ampacity'
import { simulateCurrent } from '../src/core/current/solver'
import { strengthenVias } from '../src/core/edit/route/viaPair'
import { scoreDesign } from '../src/core/design/score'
import { runDrc } from '../src/core/drc'
import { rulesOf } from '../src/core/rules'
import { viaShare } from '../src/core/current/viaShare'
import type { Board } from '../src/core/model'
import { feld } from './fixtures/feld'
import { Mini } from './fixtures/miniBoard'

let bad = 0
const ok = (c: boolean, t: string) => { console.log(`  ${c ? 'ok' : 'FEHLER'}  ${t}`); if (!c) bad++ }
const near = (a: number, b: number, d: number) => Math.abs(a - b) <= d, one = viaCurrent(0.3)
/** zwei Klemmen an VMOT und GND */
const two = (amps: number, x2 = 44) => {
  const m = new Mini(50, 30); for (const [r, x] of [['J1', 6], ['J2', x2]] as const) m.part(r, { x, y: 15 }, [{ n: '1', x: 0, y: 0, w: 2, h: 2, net: 'VMOT' }, { n: '2', x: 0, y: 6, w: 2, h: 2, net: 'GND' }])
  m.board.rules = { ...rulesOf(m.board), classes: [{ name: 'Strom', nets: ['VMOT'], trackWidth: 2, current: amps }] } as Board['rules']; return m
}
const via = (m: Mini, x: number, y = 15, drill = 0.3) => { m.board.vias.push({ at: { x, y }, d: drill + 0.3, drill, net: m.net('VMOT') }) }
const load = (b: Board) => trackLoads(b).find(l => l.name === 'VMOT')!
{
  // Brücke über die Unterseite: hin zwei Vias, zurück eines, alle innerhalb von 4 mm
  const m = two(2.4); m.track('VMOT', [[6, 15], [20, 15]], 2).track('VMOT', [[19, 15], [23, 15]], 2, 'B.Cu').track('VMOT', [[23, 15], [44, 15]], 2); via(m, 19); via(m, 20); via(m, 23)
  const l = load(m.board), a = l.viaAmps!
  ok(l.viaSolved && near(a.get(2)!, 2.4, 0.01) && near(a.get(0)! + a.get(1)!, 2.4, 0.01) && l.weakVias.join() === '2', `Hinweg geteilt (${a.get(0)!.toFixed(2)} + ${a.get(1)!.toFixed(2)} A), Rückweg allein ${a.get(2)!.toFixed(2)} A: zu schwach, obwohl 3 Vias beieinander ${(3 * one).toFixed(1)} A trügen`)
  const T = [{ ref: 'J1', pad: '1', role: 'source' as const, current: 2.4 }, { ref: 'J2', pad: '1', role: 'load' as const, current: 2.4 }], g = simulateCurrent(m.board, 'VMOT', T, { maxCells: 60000, copperTemp: 60, gridCheck: false }), ex = (i: number) => g.vias.find(v => v.kind === 'via' && v.i === i)!.amps
  ok([0, 1, 2].every(i => near(a.get(i)!, ex(i), 0.15 * ex(2))), `stimmt mit der Rasterlösung überein (${[0, 1, 2].map(i => `${a.get(i)!.toFixed(2)}/${ex(i).toFixed(2)}`).join(', ')} A)`)
  const s = strengthenVias(m.board), after = load(s)
  ok(s.vias.length > 3 && !after.weakVias.length && !runDrc(s).violations.some(v => v.severity === 'error' && v.kind !== 'open'), `Verstärken: ${s.vias.length - 3} Via dazu, höchstens ${after.viaMax!.amps.toFixed(2)} A bei ${after.viaMax!.cap.toFixed(2)} A`)
}
{
  // kurzer Lagenwechsel zwischen zwei Vias: In einer Reihe ist kein Platz, die neuen Vias stehen rundherum
  const m = two(4), c = m.board.rules!.classes![0]; c.trackWidth = 0.5
  m.track('VMOT', [[6, 15], [20, 15]], 0.5).track('VMOT', [[20, 15], [21.2, 15]], 0.5, 'B.Cu').track('VMOT', [[21.2, 15], [44, 15]], 0.5); via(m, 20, 15); via(m, 21.2, 15)
  // Masse auf der Unterseite links und rechts daneben: Längs der Bahn geht es dort nicht weiter
  m.track('GND', [[19.2, 6], [19.2, 24]], 0.3, 'B.Cu').track('GND', [[22, 6], [22, 24]], 0.3, 'B.Cu')
  const was = load(m.board), s = strengthenVias(m.board), after = load(s), bent = s.tracks.filter(t => { const x = Math.abs(t.a.x - t.b.x), y = Math.abs(t.a.y - t.b.y); return Math.min(x, y, Math.abs(x - y)) > 1e-3 })
  ok(was.weakVias.length === 2 && !after.weakVias.length && !bent.length && !runDrc(s).violations.some(v => v.severity === 'error' && v.kind !== 'open'), `kurzer Lagenwechsel, 4 A: ${s.vias.length - 2} Vias dazu, höchstens ${after.viaMax!.amps.toFixed(2)} A bei ${after.viaMax!.cap.toFixed(2)} A, nur 45°`)
}
{
  // Überspannungsschutz als Abzweig: hinter dem Via geht nichts weiter; im Durchlauf führt dasselbe Via 5 A
  const tvs = (through: boolean): Board => {
    const m = two(5); m.part('D1', { x: 30, y: 8 }, [{ n: '1', x: 0, y: 0, w: 2.4, h: 2, net: 'VMOT' }, { n: '2', x: 5, y: 0, w: 2.4, h: 2, net: 'GND' }])
    m.track('VMOT', [[6, 15], [24, 15]], 3).track('VMOT', [[24, 15], [24, 8]], 3, 'B.Cu').track('VMOT', [[24, 8], [30, 8]], 3); via(m, 24, 15); via(m, 24, 8)
    if (through) m.track('VMOT', [[30, 8], [44, 15]], 3); else m.track('VMOT', [[24, 15], [44, 15]], 3)
    const d = m.board.footprints.find(f => f.ref === 'D1')!; d.value = 'SMAJ28CA'; return m.board
  }
  const off = load(tvs(false)), on = load(tvs(true))
  ok(!off.weakVias.length && !off.viaRisk.length && (off.viaMax?.amps ?? 0) < 0.01, 'Diode als Abzweig: Vias stromlos')
  ok(on.weakVias.length === 2 && near(on.viaMax!.amps, 5, 0.01), `Diode im Durchlauf: beide Vias mit ${on.viaMax!.amps.toFixed(1)} A gemeldet`)
}
{
  // Via-Feld zwischen zwei Flächen gegen eine unabhängige Rechnung (finite Differenzen, 0,1 mm, 77 314 Knoten, außerhalb des Projekts): je Via 12 A allein an J2 bzw. J3, der höhere Wert
  const soll = [2.087, 1.949, 1.255, 1.129, 0.884, 0.754, 0.895, 0.769, 1.304, 1.184, 2.200, 2.077], b = feld(), l = load(b), ist = soll.map((_, i) => l.viaAmps!.get(i)!), top = Math.max(...ist)
  ok(l.viaNet === true && top >= 2.2 * 0.98 && top <= 2.2 * 1.2, `Via-Feld: stärkstes Via ${top.toFixed(2)} A, unabhängig gerechnet 2,20 A`)
  ok(ist.every((a, i) => a >= soll[i] * 0.95 && a <= soll[i] * 1.2), `alle 12 Vias zwischen −5 und +20 % (${ist.map((a, i) => ((a / soll[i] - 1) * 100).toFixed(0)).join(', ')} %)`)
}
{
  // Abzweig hinter einer 0,5-A-Sicherung: das Via davor führt nicht den ganzen Netzstrom von 5 A
  const m = two(5); m.track('VMOT', [[6, 15], [44, 15]], 3).track('VMOT', [[20, 15], [20, 7]], 0.6, 'B.Cu'); via(m, 20, 15); via(m, 20, 7)
  m.part('F1', { x: 24, y: 7 }, [{ n: '1', x: 0, y: 0, w: 1.4, h: 1.4, net: 'VMOT' }, { n: '2', x: 5, y: 0, w: 1.4, h: 1.4, net: 'FUSED' }]).track('VMOT', [[20, 7], [24, 7]], 0.6)
  m.board.footprints.find(f => f.ref === 'F1')!.value = 'PTC 0,5A/15V'; const l = load(m.board)
  ok(!l.weakVias.length && near(l.viaMax!.amps, 1, 0.01), `Abzweig hinter der Sicherung: ${l.viaMax!.amps.toFixed(2)} A statt 5 A`)
}
{
  // Leistungsfläche: mit erkennbarer Speisung gerechnet, sonst nicht geprüft und nie bestellfertig
  const m = two(3); m.track('VMOT', [[6, 15], [20, 15]], 2).track('VMOT', [[20, 15], [30, 15]], 2, 'B.Cu').track('VMOT', [[30, 15], [44, 15]], 2); via(m, 20); via(m, 30)
  const sq = [{ x: 4, y: 13 }, { x: 21, y: 13 }, { x: 21, y: 17 }, { x: 4, y: 17 }], n = m.net('VMOT')
  const b: Board = { ...m.board, pours: [{ layer: 'F.Cu', net: n, outline: sq, clearance: 0.2, firm: true } as NonNullable<Board['pours']>[number]], zones: [{ layer: 'F.Cu', net: n, polys: [sq], filled: true, pour: 0 }] }
  const l = load(b); ok(l.area === true && l.viaSolved && l.weakVias.length === 2 && !l.open!.vias.length, 'Vias neben einer Leistungsfläche werden bewertet')
  ok(scoreDesign(b).gates.some(g => !g.ok && /Vias tragen/.test(g.title)), 'und sperren die Bestellung')
  const small = structuredClone(b); small.vias.push({ at: { x: 25, y: 15 }, d: 0.4, drill: 0.2, net: n }); const g = scoreDesign(small).gates.find(x => !x.ok && /Vias tragen/.test(x.title))
  ok(!!g && /Bohrung 0,3 mm.*trägt einzeln 1,48 A/.test(g.detail ?? ''), `der genannte Tragwert gehört zum genannten Via, nicht zu einem kleineren daneben (${g?.detail})`)
  const blind: Board = { ...b, footprints: b.footprints.map(f => f.ref === 'J2' ? { ...f, ref: 'C2' } : f) }, q = load(blind)
  ok(!q.viaSolved && q.open!.vias.length === 2 && scoreDesign(blind).reservations.some(t => /Vias nicht geprüft/.test(t)), 'ohne erkennbare Last: „nicht geprüft", höchstens fast fertig')
  ok(load({ ...b, footprints: b.footprints.map(f => f.ref === 'J2' ? { ...f, ref: 'TP2' } : f) }).weakVias.length === 2, 'eine Klemme mit dem Bezeichner TP2 zählt als Last wie J2')
}
{
  // Dieselbe Platine, andere Angaben: Das Ergebnis darf nicht aus der vorigen Rechnung stammen
  const m = two(5); m.track('VMOT', [[6, 15], [44, 15]], 3).track('VMOT', [[20, 15], [20, 7]], 0.6, 'B.Cu'); via(m, 20, 15); via(m, 20, 7)
  m.part('F1', { x: 24, y: 7 }, [{ n: '1', x: 0, y: 0, w: 1.4, h: 1.4, net: 'VMOT' }, { n: '2', x: 5, y: 0, w: 1.4, h: 1.4, net: 'AUS' }]).track('VMOT', [[20, 7], [24, 7]], 0.6); m.part('J3', { x: 34, y: 7 }, [{ n: '1', x: 0, y: 0, w: 1.4, h: 1.4, net: 'AUS' }, { n: '2', x: 5, y: 0, w: 1.4, h: 1.4, net: 'GND' }]); m.board.footprints.find(f => f.ref === 'F1')!.value = '10 A'
  const n = m.net('VMOT'), a = m.net('AUS'), top = (c: Map<number, { current: number }>, bd: Board = m.board) => viaShare(bd, n, 5, c, 0.018)!.vias.get(1)!
  const free = new Map([[n, { current: 5 }]]), tied = new Map([[n, { current: 5 }], [a, { current: 0.5 }]]), x = top(free), y = top(tied), fresh = top(tied, structuredClone(m.board)); ok(near(y, fresh, 1e-6) && y < x - 1, `anderer Strom am Nachbarnetz: ${x.toFixed(2)} → ${y.toFixed(2)} A, frisch gerechnet ${fresh.toFixed(2)} A`)
}
console.log(bad ? `${bad} Fehler` : 'Alles in Ordnung.'); process.exit(bad ? 1 : 0)
