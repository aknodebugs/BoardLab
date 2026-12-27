// Randfälle des Verlegers: getrennte Seiten, vorhandenes Kupfer, Sacklöcher, Sperrflächen und Bohrungen:  npx tsx tests/routerRand.ts
import { runDrc } from '../src/core/drc'
import { freeCopper } from '../src/core/edit/freeCopper'
import { frameShapes } from '../src/core/edit/outlineShapes'
import { Clearance } from '../src/core/edit/route/clear'
import { negotiate, type NegNet } from '../src/core/edit/route/negotiate'
import { thinTracks } from '../src/core/edit/route/pinch'
import { relieve } from '../src/core/edit/route/relief'
import { alignPads, dropBad, pruneLoose } from '../src/core/edit/route/tidy'
import { stripWidth } from '../src/core/edit/route/trunk'
import { untangle } from '../src/core/edit/route/untangle'
import { viaClusters } from '../src/core/edit/route/viaCluster'
import { strengthenVias } from '../src/core/edit/route/viaPair'
import { wideSwitch } from '../src/core/design/switchNode'
import { arcPoints, distToSegment } from '../src/core/geom'
import { rulesOf } from '../src/core/rules'
import type { Board, Pour, Track, Vec2, Via } from '../src/core/model'
import { Mini } from './fixtures/miniBoard'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const part = (name: string, f: () => void) => { console.log(name); try { f() } catch (e) { ok(false, `Absturz: ${(e as Error).message}`) } }
const VIA = { d: 0.6, drill: 0.3 }, FOUR = ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu']
const four = (b: Board): Board => ({ ...b, copperLayers: FOUR, footprints: b.footprints.map(f => ({ ...f, pads: f.pads.map(p => p.type === 'thru' ? { ...p, layers: [...FOUR, 'F.Mask', 'B.Mask'] } : p) })) })
const cls = (b: Board, ...c: object[]): Board => ({ ...b, rules: { ...rulesOf(b), classes: c } as Board['rules'] })
const neg = (net: number): NegNet => ({ net, w: 0.25, wn: 0.25, via: VIA, narrow: 2, viaFactor: 1 })
const errs = (b: Board, ...k: string[]) => runDrc(b).violations.filter(v => v.severity === 'error' && k.includes(v.kind))
/** Optokoppler: Netze E_A und E_K bilden die getrennte Eingangsseite */
const opto = (m: Mini, x: number, y: number) => m.part('U9', { x, y }, [{ n: '1', x: -1.27, y: -3.8, net: 'E_A' }, { n: '2', x: 1.27, y: -3.8, net: 'E_K' }, { n: '3', x: 1.27, y: 3.8, net: 'GND' }, { n: '4', x: -1.27, y: 3.8, net: 'IN' }], { value: 'LTV-817S' })
/** kleinster Abstand der neuen Bahnen eines Netzes zu einem Linienzug, Mitte zu Mitte */
const away = (ts: Track[], pts: Vec2[]) => Math.min(...ts.flatMap(t => Array.from({ length: 101 }, (_, i) => ({ x: t.a.x + (t.b.x - t.a.x) * i / 100, y: t.a.y + (t.b.y - t.a.y) * i / 100 }))).flatMap(p => pts.slice(1).map((q, i) => distToSegment(p, pts[i], q))))

part('Zwei getrennte Seiten in einer Netzklasse', () => {
  const m = new Mini(60, 40); opto(m, 12, 30)
  // Relais: Spule 2/9, Kontakte 1, 5, 6, 10
  m.part('K1', { x: 44, y: 28 }, [{ n: '2', x: -4, y: 6, net: 'SPULE' }, { n: '9', x: 4, y: 6, net: '+5V' }, { n: '1', x: -4, y: -6, net: 'NC' }, { n: '5', x: 0, y: -6, net: 'COM' }, { n: '10', x: 4, y: -6, net: 'NO' }], { value: 'G5V-1 DC5', thru: 0.8 })
  m.part('J1', { x: 12, y: 6 }, [{ n: '1', x: -4, y: 0, net: 'E_A' }, { n: '2', x: 4, y: 0, net: 'E_K' }], { thru: 1 }).part('J2', { x: 30, y: 18 }, [{ n: '1', x: 0, y: 0, net: 'COM' }], { thru: 1 })
  // ein langes Pad der Eingangsseite oben, quer auf dem Weg von COM
  m.part('R1', { x: 37, y: 18 }, [{ n: '1', x: 0, y: 0, w: 1, h: 26, net: 'E_A' }])
  const b = cls(m.board, { name: 'Getrennt', nets: ['E_A', 'E_K', 'NC', 'COM', 'NO'], clearance: 2 }), r = negotiate(b, { nets: ['E_K', 'COM'].map(n => neg(m.net(n))), work: 1e8 }), t = r.board.tracks.filter(t => t.net === m.net('COM')), p = [{ x: 37, y: 5.5 }, { x: 37, y: 30.5 }]
  ok(!r.left.length && t.length > 0 && away(t, p) >= 2.5, `Relaiskontakt hält auch auf der Rückseite Abstand zum Pad der Eingangsseite: ${away(t, p).toFixed(2)} mm bis zur Mitte`)
})

part('Getrennte Seite: vorhandenes Kupfer sperrt auch die anderen Lagen', () => {
  // +3V3 will von links nach rechts; quer dazu liegt Kupfer der Eingangsseite, mit einem Umweg außen herum
  const run = (put: (m: Mini) => void) => {
    const m = new Mini(40, 40); opto(m, 34, 32); m.part('J1', { x: 4, y: 14 }, [{ n: '1', x: 0, y: 0, net: 'S' }], { thru: 1 }).part('J2', { x: 26, y: 14 }, [{ n: '1', x: 0, y: 0, net: 'S' }], { thru: 1 }); put(m)
    const b = cls(four(m.board), { name: 'Getrennt', nets: ['E_A', 'E_K'], clearance: 2, inner: 0.2 }), r = negotiate(b, { nets: [neg(m.net('S'))], work: 1e8 })
    return { left: r.left.length, t: r.board.tracks.slice(b.tracks.length) }
  }
  const box = [{ x: 14, y: 8 }, { x: 16, y: 8 }, { x: 16, y: 18 }, { x: 14, y: 18 }, { x: 14, y: 8 }]
  const z = run(m => m.zone('E_A', 'F.Cu', 14, 8, 16, 18)); ok(!z.left && away(z.t, box) >= 2.12, `feste Fläche: ${away(z.t, box).toFixed(2)} mm bis zur Bahnmitte, verlangt 2,125 mm`)
  const arc = { a: { x: 15, y: 20 }, m: { x: 9, y: 14 }, b: { x: 15, y: 8 } }, pts = arcPoints(arc.a, arc.m, arc.b)
  const a = run(m => m.board.tracks.push({ layer: 'F.Cu', ...arc, w: 0.2, net: m.net('E_A') })); ok(!a.left && away(a.t, pts) >= 2.21, `Bogen: ${away(a.t, pts).toFixed(2)} mm, verlangt 2,225 mm`)
  const v = run(m => m.board.vias.push({ at: { x: 15, y: 14 }, ...VIA, net: m.net('E_A'), span: ['F.Cu', 'In1.Cu'] })), p = [{ x: 15, y: 14 }, { x: 15, y: 14 }]; ok(!v.left && away(v.t, p) >= 2.41, `Sackloch: ${away(v.t, p).toFixed(2)} mm, verlangt 2,425 mm`)
})

part('Trennstrecke einer Netzklasse über alle Lagen', () => {
  const m = new Mini(30, 20); m.track('HV', [[15, 2], [15, 18]]); const s = m.net('S'), b = (far: boolean) => new Clearance(cls(m.board, { name: 'HV', nets: ['HV'], clearance: 2, ...(far ? { allLayers: true } : {}) }))
  const under = [{ x: 16.5, y: 4 }, { x: 16.5, y: 16 }] as const
  ok(!b(true).free('B.Cu', ...under, 0.2, s) && b(false).free('B.Cu', ...under, 0.2, s) && b(true).free('B.Cu', { x: 17.3, y: 4 }, { x: 17.3, y: 16 }, 0.2, s), 'andere Lage nur mit der Vorgabe gesperrt, und nur bis zum verlangten Abstand')
  const r = negotiate(cls(new Mini(30, 20).part('J1', { x: 4, y: 10 }, [{ n: '1', x: 0, y: 0, net: 'HV' }]).part('J2', { x: 4, y: 16 }, [{ n: '1', x: 0, y: 0, net: 'HV' }]).part('J3', { x: 26, y: 10 }, [{ n: '1', x: 0, y: 0, net: 'S' }]).board, { name: 'HV', nets: ['HV'], clearance: 2, allLayers: true }), { nets: [neg(1)], work: 1e7 }); ok(!r.left.length, 'das eigene Netz bleibt verlegbar')
})

part('Nachprüfung neuer Vias', () => {
  const m = new Mini(30, 20).via('A', 10, 10).via('A', 10.4, 10).via('A', 20, 10), v = m.board.vias
  const d = dropBad(m.board, new Set(), new Set([v[1]])); ok(d.board.vias.length === 2 && !d.board.vias.includes(v[1]), 'Bohrung zu nah an der nächsten, auch im eigenen Netz: Via entfernt')
  const far = new Mini(30, 20).via('A', 10, 10).via('A', 10.55, 10).board; ok(dropBad(far, new Set(), new Set([far.vias[1]])).board === far, '0,25 mm zwischen den Bohrungen erlaubt die Regelprüfung: Via bleibt')
  const poly = [{ x: 18, y: 8 }, { x: 22, y: 8 }, { x: 22, y: 12 }, { x: 18, y: 12 }], k = { ...m.board, vias: [v[2]], pourCutouts: [{ layer: '*', poly, bans: ['via'] }] } as Board
  ok(!dropBad(k, new Set(), new Set([v[2]])).board.vias.length, 'im Sperrbereich für Vias: entfernt')
  const blind: Via = { at: { x: 10, y: 10 }, ...VIA, net: m.net('A'), span: ['F.Cu', 'In1.Cu'] }, q = new Mini(30, 20); q.net('A'); q.track('B', [[5, 10], [15, 10]], 0.2, 'B.Cu')
  const on = (l: string) => { const b = four({ ...q.board, vias: [blind], tracks: q.board.tracks.map(t => ({ ...t, layer: l })) }); return dropBad(b, new Set(), new Set([blind])).board.vias.length }
  ok(on('B.Cu') === 1 && on('In1.Cu') === 0, 'Sackloch: fremde Bahn darunter stört nicht, auf seiner Lage schon')
})

part('Engstelle verbreitern lässt Vorhandenes liegen', () => {
  const m = new Mini(50, 30).part('J1', { x: 4, y: 15 }, [{ n: '1', x: 0, y: 0, w: 3, h: 3, net: 'VM' }]).part('J2', { x: 46, y: 15 }, [{ n: '1', x: 0, y: 0, w: 3, h: 3, net: 'VM' }])
  m.track('VM', [[4, 15], [46, 15]], 1).track('SIG', [[10, 16.2], [40, 16.2]]).via('SIG', 25, 25).via('SIG', 30, 25)
  const old = m.board.vias[0], sig = m.net('SIG'), x = relieve(m.board, { tracks: new Set(), vias: new Set([old]) }, n => n === sig ? 0.2 : 3, n => n === sig, b => b, b => b)
  ok(x.tracks.some(t => t.net === m.net('VM') && t.w > 1.5), 'Leistungsbahn ist breiter')
  ok(x.vias.length === 1 && x.vias[0] === old, `das vorhandene Via des Signals bleibt, das neue weicht (${x.vias.length} Vias)`)
})

part('Bahnende ausrichten: Via mit fester Bahn auf der Gegenseite', () => {
  const m = new Mini(30, 20).part('U1', { x: 5, y: 5 }, [{ n: '1', x: 0, y: 0, net: 'A' }]).via('A', 12, 5.04).track('A', [[5.04, 5.04], [12, 5.04]]).track('A', [[12, 5.04], [12, 12]], 0.2, 'B.Cu')
  const go = (hold: boolean) => { const b = { ...m.board, tracks: [...m.board.tracks, ...(hold ? [{ layer: 'B.Cu', a: { x: 12, y: 5.04 }, b: { x: 20, y: 5.04 }, w: 0.2, net: m.net('A') }] : [])] }; return alignPads(b, new Set(m.board.tracks), 0.06).board }
  ok(go(false).vias[0].at.y === 5, 'ohne feste Bahn rückt das Via auf die Achse des Pads'); ok(go(true).vias[0].at.y === 5.04, 'mit fester Bahn bleibt es, wo sie endet')
})

part('Lose Enden an Sacklöchern', () => {
  const m = new Mini(30, 20).part('U1', { x: 5, y: 5 }, [{ n: '1', x: 0, y: 0, net: 'A' }]).track('A', [[5, 5], [12, 5]]).track('A', [[12, 5], [20, 5]], 0.2, 'B.Cu').part('U2', { x: 20, y: 5 }, [{ n: '1', x: 0, y: 0, net: 'A' }], { side: 'bottom' })
  m.board.vias.push({ at: { x: 12, y: 5 }, ...VIA, net: m.net('A'), span: ['F.Cu', 'In1.Cu'] }); const p = pruneLoose(four(m.board))
  ok(!p.tracks.some(t => t.layer === 'B.Cu'), 'ein Sackloch hält keine Bahn auf einer Lage, die es nicht erreicht')
})

part('Fläche mit Loch, viele Lagen', () => {
  const m = new Mini(40, 30).zone('GND', 'F.Cu', 5, 5, 35, 25), hole = [{ x: 15, y: 10 }, { x: 25, y: 10 }, { x: 25, y: 20 }, { x: 15, y: 20 }]; m.board.zones[0].holes = [[hole]]
  const c = new Clearance(m.board), s = m.net('S'); ok(c.free('F.Cu', { x: 17, y: 15 }, { x: 23, y: 15 }, 0.2, s) && !c.free('F.Cu', { x: 17, y: 10.15 }, { x: 23, y: 10.15 }, 0.2, s) && !c.free('F.Cu', { x: 12, y: 15 }, { x: 20, y: 15 }, 0.2, s), 'im Loch einer festen Fläche ist Platz, am Rand und über das Kupfer nicht')
  const t = new Mini(30, 20).track('B', [[5, 10], [25, 10]]), many = { ...t.board, copperLayers: ['F.Cu', ...Array.from({ length: 30 }, (_, i) => `In${i + 1}.Cu`), 'B.Cu'] }
  ok(!new Clearance(many).viaFree({ x: 15, y: 10 }, 0.6, 0.3, t.net('A')), '32 Lagen: Via auf fremder Bahn wird abgewiesen')
  const g = new Mini(30, 20).board; g.graphics.push({ layer: 'B.Cu', shape: { t: 'line', a: { x: 5, y: 5 }, b: { x: 9, y: 5 }, w: 0.5 } } as Board['graphics'][number])
  ok(freeCopper(g)[0].layers.join() === '1' && freeCopper({ ...g, copperLayers: FOUR })[0].layers.join() === '3', 'Zeichnung auf Kupfer folgt einer geänderten Lagenzahl')
})

part('Via-Gruppen und größere Vias', () => {
  const m = new Mini(40, 20).part('J1', { x: 4, y: 10 }, [{ n: '1', x: 0, y: 0, w: 3, h: 3, net: 'VM' }]).part('J2', { x: 36, y: 10 }, [{ n: '1', x: 0, y: 0, w: 3, h: 3, net: 'VM' }], { side: 'bottom' }).track('VM', [[4, 10], [20, 10]], 3).track('VM', [[20, 10], [36, 10]], 3, 'B.Cu').via('VM', 20, 10)
  const go = (busy: boolean) => { const b = cls(four({ ...m.board, tracks: [...m.board.tracks, ...(busy ? [{ layer: 'In1.Cu', a: { x: 5, y: 10.7 }, b: { x: 35, y: 10.7 }, w: 0.2, net: m.net('S') }] : [])] }), { name: 'Strom', nets: ['VM'], trackWidth: 3, current: 5 }); return viaClusters(b, new Set()) }
  ok(go(false).vias.length > 1, `freie Innenlagen: Gruppe aus ${go(false).vias.length} Vias`); ok(!errs(go(true), 'short', 'clearance').length, 'fremde Bahn auf der Innenlage: keine Gruppe durch sie hindurch')
  const p = new Mini(40, 30); for (const [i, n] of ['A', 'B'].entries()) { const y = 10 + i * 0.95; p.part('J' + n, { x: 4, y: y + (i ? 5 : -5) }, [{ n: '1', x: 0, y: 0, w: 2, h: 2, net: n }]).part('K' + n, { x: 36, y: y + (i ? 5 : -5) }, [{ n: '1', x: 0, y: 0, w: 2, h: 2, net: n }], { side: 'bottom' }).track(n, [[4, y + (i ? 5 : -5)], [20, y + (i ? 5 : -5)], [20, y]], 0.4).track(n, [[20, y], [20, y + (i ? 5 : -5)], [36, y + (i ? 5 : -5)]], 0.4, 'B.Cu').via(n, 20, y) }
  const b = cls(p.board, { name: 'Strom', nets: ['A', 'B'], trackWidth: 0.4, current: 2.2 }), s = strengthenVias(b); ok(s !== b && !errs(s, 'short', 'clearance', 'holes').length, `zwei Vias nebeneinander in einer Runde verstärkt: ${s.vias.map(v => v.d).join(' und ')} mm, kein Abstandsfehler`)
})

part('Sacklöcher und Bögen in der Strombreite', () => {
  const m = new Mini(40, 20), n = m.net('VM'), o = [{ x: 2, y: 8 }, { x: 38, y: 8 }, { x: 38, y: 12 }, { x: 2, y: 12 }]
  m.track('VM', [[5, 10], [35, 10]], 1).zone('VM', 'B.Cu', 2, 8, 38, 12); m.board.zones[0].pour = 0; m.board.pours = [{ layer: 'B.Cu', net: n, outline: o, firm: true, priority: 0 } as Pour]
  const w = (span?: [string, string]) => { const b = four({ ...m.board, vias: [4.6, 8, 12, 16, 20, 24, 28, 32, 35.4].map(x => ({ at: { x, y: 10 }, ...VIA, net: n, ...(span ? { span } : {}) })) }); return stripWidth(b, b.tracks[0], 3) }
  ok(w() > 1.2 && w(['F.Cu', 'In1.Cu']) === 1, 'die Gegenseite zählt nur, wenn die Vias sie erreichen')
  const t = new Mini(40, 30), N = t.net('VM'); t.track('VM', [[4, 10], [15, 10]], 3).track('VM', [[17, 10], [30, 10]], 3); t.board.tracks.push({ layer: 'F.Cu', a: { x: 15, y: 10 }, m: { x: 16, y: 13 }, b: { x: 17, y: 10 }, w: 0.6, net: N })
  t.part('J1', { x: 4, y: 10 }, [{ n: '1', x: 0, y: 0, w: 3, h: 3, net: 'VM' }]).part('J2', { x: 30, y: 10 }, [{ n: '1', x: 0, y: 0, w: 3, h: 3, net: 'VM' }])
  const thin = thinTracks(cls(t.board, { name: 'Strom', nets: ['VM'], trackWidth: 3, current: 5 }), () => 3).find(x => x.t.m)
  ok((thin?.heat?.len ?? 0) > 6, `Bogen zählt mit seiner Länge: ${thin?.heat?.len.toFixed(1)} mm, Sehne 2 mm`)
})

part('Letzte Lücken: ein Bogen im Weg wird mit gelöst', () => {
  const m = new Mini(60, 40).part('J1', { x: 20, y: 20 }, [{ n: '1', x: 0, y: 0, net: 'A' }]).part('J2', { x: 26, y: 20 }, [{ n: '1', x: 0, y: 0, net: 'A' }]); m.board.tracks.push({ layer: 'F.Cu', a: { x: 23, y: 38 }, m: { x: 8, y: 23 }, b: { x: 23, y: 8 }, w: 0.2, net: m.net('B') })
  // Bogen um (23, 23) mit Radius 15; die Sehne läuft mitten durch die Lücke, der Bogen nicht
  const seen: number[][] = []; untangle(m.board, { tracks: new Set(), vias: new Set() }, () => true, () => true, (b, n) => { seen.push(n); return b }, () => false)
  ok(seen.length === 3 && !seen[0].includes(m.net('B')), 'gemessen wird am Bogen, nicht an seiner Sehne')
})

part('Rahmen und Schaltknoten', () => {
  const f = { arms: 4, armWidth: 8, padDiameter: 10, motorHole: 7, width: 60, height: 60, radius: 3, fillet: 2 }, bad = (span: number) => { try { frameShapes({ x: 50, y: 50 }, { ...f, span }); return '' } catch (e) { return (e as Error).message } }
  ok(/im Mittelteil/.test(bad(70)) && !bad(110), 'Motorachse unter der Ecke des Mittelteils wird abgewiesen')
  const m = new Mini(40, 30).part('U1', { x: 10, y: 10 }, ['VIN', 'GND', 'SW', 'FB', 'EN'].map((net, i) => ({ n: String(i + 1), x: 0, y: i, net }))).two('L1', 20, 10, 'SW', '+5V'); m.board.footprints[0].pads.forEach((p, i) => { p.pin = ['VIN', 'GND', 'SW', 'FB', 'EN'][i] })
  m.net('X'); const r = wideSwitch(cls(m.board, { name: 'Schaltknoten', nets: ['X'], trackWidth: 0.8 })), names = rulesOf(r).classes.map(c => c.name)
  ok(names.length === 2 && new Set(names).size === 2, `jede Klasse hat ihren Namen: ${names.join(', ')}`); ok(rulesOf(wideSwitch(r)).classes.map(c => c.name).join() === names.join(), 'noch einmal aufgerufen bleiben die Namen')
})
console.log(failed ? `\n${failed} FEHLER` : '\nAlles bestanden'); process.exit(failed ? 1 : 0)
