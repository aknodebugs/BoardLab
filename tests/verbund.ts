// Verbund aus mehreren Platinen: Datei, Pfade, Ausrichten gesteckter Leisten, Prüfung der Pins, die wirklich aufeinander liegen.
//   npx tsx tests/verbund.ts
import type { Board } from '../src/core/model'
import { importKicadPcb } from '../src/core/kicad/importPcb'
import { nearBoards } from '../src/main/userFiles'
import { absPath, fitPins, freeSpot, layoutSystem, loadSystem, partnersFor, place, relPath, saveSystem, stackGap, type Plug, type System } from '../src/core/system/system'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
/** Leiste cols × rows; wie in der KiCad-Bibliothek liegt die zweite Reihe bei Stiften rechts, bei Buchsen links, auf der Unterseite gespiegelt */
const NETS = ['GND', 'SDA', 'SCL', '+5V', 'TX', '+3V3', 'RX', 'EN']
interface L { ref: string; lib: string; x: number; y: number; rot?: number; side?: 'F' | 'B'; cols?: number; rows?: number; nets?: string[]; pitch?: number }
const platine = (name: string, w: number, h: number, l: L[]): Board => importKicadPcb(`(kicad_pcb (version 20221018) (general (thickness 1.6)) (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (44 "Edge.Cuts" user))
 (net 0 "") ${NETS.map((n, i) => `(net ${i + 1} "${n}")`).join(' ')}
 (gr_rect (start 0 0) (end ${w} ${h}) (layer "Edge.Cuts") (width 0.1))
 ${l.map(c => { const cols = c.cols ?? 4, rows = c.rows ?? 1, s = c.side ?? 'F', p = c.pitch ?? 2.54, nets = c.nets ?? NETS
    return `(footprint "Lib:${c.lib}" (layer "${s}.Cu") (at ${c.x} ${c.y} ${c.rot ?? 0}) (property "Reference" "${c.ref}" (at 0 0) (layer "${s}.SilkS")) ${Array.from({ length: cols * rows }, (_, i) => { const x = (i % rows) * p, y = Math.floor(i / rows) * p, n = nets[i % nets.length]; return `(pad "${i + 1}" thru_hole circle (at ${(s === 'B') !== /Socket/.test(c.lib) ? -x : x} ${y} ${c.rot ?? 0}) (size 1.7 1.7) (drill 1) (layers "*.Cu") (net ${NETS.indexOf(n) + 1} "${n}"))` }).join(' ')})` }).join('\n')})`, name)
const sys = (plugs: Plug[], n = 2): System => ({ name: 'T', boards: ['a', 'b', 'c'].slice(0, n).map((id, i) => ({ id, path: `./${id}.boardlab`, name: id, pose: { x: i * 80 + 7, y: 3, z: 0, rot: i ? 0 : 30, flip: false } })), plugs })
const P = (ra: string, rb: string, o: Partial<Plug> = {}): Plug => ({ a: { board: 'a', ref: ra }, b: { board: 'b', ref: rb }, ...o })
/** Pads gleicher Zuordnung liegen im Verbund aufeinander */
const deckt = (m: Map<string, Board>, l: ReturnType<typeof layoutSystem>, i = 0) => { const s = l.plugs[i], at = (e: { board: string; ref: string }, num: string) => { const b = m.get(e.board)!; return place(b, l.poses.get(e.board)!, b.footprints.find(f => f.ref === e.ref)!.pads.find(p => p.num === num)!.at) }
  return !!s.map && Object.entries(s.map).every(([x, y]) => { const p = at(s.plug.a, x), q = at(s.plug.b, y); return Math.hypot(p.x - q.x, p.y - q.y) < 0.02 }) }

console.log('Datei und Pfade')
{
  const s = sys([P('J1', 'J2', { turn: true, gap: 12.5, through: 'b' })]); ok(JSON.stringify(loadSystem(saveSystem(s))) === JSON.stringify(s), 'speichern und laden ergibt dasselbe')
  const bad = loadSystem(JSON.stringify({ boardsys: 1, boards: [{ id: 'a', path: 'x' }, { id: 'a', path: 'y' }, { path: 'z' }, { id: 'b', path: 'q', pose: { x: 'nan', rot: 1e9 } }], plugs: [{ a: { board: 'a', ref: 'J1' }, b: { board: 'weg', ref: 'J1' } }, { a: { board: 'a', ref: 'J1' }, b: { board: 'a', ref: 'J2' } }, null] }))
  ok(bad.boards.length === 2 && !bad.plugs.length && bad.boards[1].pose.x === 0 && bad.boards[1].pose.rot === 0, 'Unbrauchbares fällt weg statt zu stören')
  const wirft = (t: string) => { try { loadSystem(t); return '' } catch (e) { return (e as Error).message } }; ok(/beschädigt/.test(wirft('{')) && /keine Verbund/.test(wirft('{"boardlab":1}')) && /neueren/.test(wirft('{"boardsys":9}')), 'fremde, kaputte und neuere Dateien werden abgelehnt')
  ok(relPath('C:\\Geraet\\ding.boardsys', 'c:\\geraet\\teile\\a.boardlab') === './teile/a.boardlab' && relPath('C:\\Geraet\\ding.boardsys', 'D:\\a.boardlab') === 'D:\\a.boardlab', 'daneben relativ, woanders voller Pfad')
  ok(absPath('C:\\Geraet\\ding.boardsys', './teile/a.boardlab') === 'C:\\Geraet\\teile\\a.boardlab' && absPath('/x/d.boardsys', './../../etc/a.boardlab') === '/x/etc/a.boardlab', 'zurückgerechnet, ohne aus dem Ordner zu führen')
}
{
  const s = (paths: string[]) => JSON.stringify({ boardsys: 1, boards: paths.map((path, i) => ({ id: 'p' + i, path })) }), here = process.platform === 'win32' ? 'C:\\g\\x.boardsys' : '/g/x.boardsys', dir = here.replace('x.boardsys', '')
  const n = nearBoards(here, s(['./a.boardlab', dir + 'sub/b.boardlab', dir + '../geheim.boardlab', '\\\\fremd\\frei\\c.boardlab', './notiz.txt', dir.slice(0, -1) + 'x/d.boardlab']), p => /\.boardlab$/.test(p))
  ok(n.length === 2 && /a\.boardlab$/.test(n[0]) && /b\.boardlab$/.test(n[1]), 'ohne Rückfrage nur Platinen neben der Verbund-Datei, keine fremden Ordner oder Netzadressen')
}
console.log('Aufstecken')
const unten = platine('unten', 50, 40, [{ ref: 'J1', lib: 'PinSocket_1x04_P2.54mm_Vertical', x: 10, y: 8 }, { ref: 'J5', lib: 'PinSocket_1x04_P2.54mm_Vertical', x: 40, y: 8 }, { ref: 'J3', lib: 'PinSocket_2x04_P2.54mm_Vertical', x: 25, y: 20, rows: 2 }])
{
  const oben = platine('oben', 40, 30, [{ ref: 'J2', lib: 'PinHeader_1x04_P2.54mm_Vertical', x: 30, y: 12, rot: 90, side: 'B' }]), m = new Map([['a', unten], ['b', oben]]), l = layoutSystem(sys([P('J1', 'J2')]), m), pb = l.poses.get('b')!
  ok(l.plugs[0].ok && deckt(m, l) && l.held.has('b') && !l.held.has('a'), 'Leiste auf der Unterseite: Pins liegen aufeinander, auch bei gedrehter Grundplatine')
  ok(!pb.flip && Math.abs(pb.z - (1.6 + 11)) < 1e-9 && l.plugs[0].guess, `liegt ungewendet darüber, Abstand 11 mm als Richtwert (z ${pb.z})`)
  ok(l.plugs[0].map!['1'] === '1' && l.plugs[0].report?.counts.error === 0, 'Pin 1 auf Pin 1, keine Fehler')
  const t = layoutSystem(sys([P('J1', 'J2', { turn: true, gap: 8 })]), m); ok(deckt(m, t) && t.plugs[0].map!['1'] === '4' && t.plugs[0].both === true && t.plugs[0].report!.counts.error > 0 && Math.abs(t.poses.get('b')!.z - 9.6) < 1e-9, 'um 180° gedreht: Pin 1 auf Pin 4, und der Kurzschluss wird gemeldet')
  const r = layoutSystem({ ...sys([P('J1', 'J2')]), boards: [...sys([]).boards].reverse() }, m); ok(deckt(m, r) && r.held.has('a') && r.poses.get('a')!.z < 0, 'steht die obere zuerst in der Liste, hängt die untere darunter')
}
{
  // Leiste oben gezeichnet, aber von unten durchgesteckt (üblich bei Aufsteckplatinen)
  const shield = platine('shield', 40, 30, [{ ref: 'J2', lib: 'PinHeader_1x04_P2.54mm_Vertical', x: 5, y: 5 }]), m = new Map([['a', unten], ['b', shield]])
  const f = layoutSystem(sys([P('J1', 'J2')]), m), t = layoutSystem(sys([P('J1', 'J2', { through: 'b' })]), m)
  ok(f.poses.get('b')!.flip && deckt(m, f), 'Leiste auf der Oberseite: Platine wird gewendet aufgesteckt')
  ok(!t.poses.get('b')!.flip && deckt(m, t) && t.plugs[0].map!['1'] === '1', 'durchgesteckt: bleibt mit der Oberseite oben')
}
{
  const zwei = platine('zwei', 40, 30, [{ ref: 'J2', lib: 'PinHeader_2x04_P2.54mm_Vertical', x: 10, y: 10, rows: 2, side: 'B' }]), gegen = platine('gegen', 40, 30, [{ ref: 'J2', lib: 'PinHeader_2x04_P2.54mm_Vertical', x: 10, y: 10, rows: 2 }])
  const g = new Map([['a', unten], ['b', zwei]]), k = new Map([['a', unten], ['b', gegen]]), lg = layoutSystem(sys([P('J3', 'J2')]), g), lw = layoutSystem(sys([P('J3', 'J2')]), k), lk = layoutSystem(sys([P('J3', 'J2', { through: 'b' })]), k)
  ok(deckt(g, lg) && Object.entries(lg.plugs[0].map!).every(([x, y]) => x === y), 'zweireihig, passend gezeichnet: jede Nummer auf derselben Nummer')
  ok(deckt(k, lw) && lw.poses.get('b')!.flip && Object.entries(lw.plugs[0].map!).every(([x, y]) => x === y), 'zweireihig auf der Oberseite, Platine gewendet: passt ebenfalls')
  ok(deckt(k, lk) && lk.plugs[0].map!['1'] === '2' && lk.plugs[0].report!.counts.warn > 0, 'zweireihig, oben gezeichnet und durchgesteckt: Reihen sind vertauscht, das fällt auf')
}
console.log('Was nicht passt')
{
  const m = (b: Board) => new Map([['a', unten], ['b', b]]), why = (b: Board, p = P('J1', 'J2')) => { const l = layoutSystem(sys([p]), m(b)); return !l.plugs[0].ok && !l.held.size && l.poses.size === 2 ? l.plugs[0].why! : '' }
  ok(/keiner Stellung/.test(why(platine('eng', 20, 20, [{ ref: 'J2', lib: 'PinHeader_1x04_P2.00mm', x: 5, y: 5, pitch: 2, side: 'B' }]))), 'anderes Raster')
  ok(/abgewinkelt/.test(why(platine('w', 20, 20, [{ ref: 'J2', lib: 'PinHeader_1x04_P2.54mm_Horizontal', x: 5, y: 5 }]))), 'abgewinkelter Stecker wird nicht geraten')
  ok(/gibt es auf der Platine nicht/.test(why(platine('o', 20, 20, []))), 'Stecker fehlt inzwischen auf der Platine')
  ok(layoutSystem(sys([P('J1', 'J2')]), new Map([['a', unten]])).plugs[0].why!.includes('nicht geladen'), 'fehlende Platine')
  const zwei = platine('z', 50, 40, [{ ref: 'J2', lib: 'PinHeader_1x04_P2.54mm', x: 40, y: 8, side: 'B' }, { ref: 'J6', lib: 'PinHeader_1x04_P2.54mm', x: 10, y: 8, side: 'B' }, { ref: 'J7', lib: 'PinHeader_1x04_P2.54mm', x: 12, y: 8, side: 'B' }])
  const l1 = layoutSystem(sys([P('J1', 'J6'), P('J5', 'J2')]), m(zwei)), l2 = layoutSystem(sys([P('J1', 'J7'), P('J5', 'J2')]), m(zwei))
  ok(l1.plugs.every(p => p.ok) && deckt(m(zwei), l1, 1), 'zwei Leisten zugleich: beide sitzen'); ok(l2.plugs[0].ok && /Versatz 2,0 mm/.test(l2.plugs[1].why ?? ''), 'zweite Leiste 2 mm daneben: wird mit Versatz gemeldet')
}
{
  const m = new Map([['a', unten], ['b', unten]]); ok(freeSpot(sys([], 1), new Map([['a', unten]]), unten).x > 7 + 25 + 25 && freeSpot({ name: '', boards: [], plugs: [] }, new Map(), unten).x === 0, 'neue Platine kommt daneben, nicht hinein')
  ok(partnersFor(unten, 'J1', unten).join() === 'J1,J5' && stackGap(2.54) === 11 && m.size === 2, 'Vorschlag: gleiche Pinzahl und gleiches Raster')
  ok(fitPins([], unten, unten.footprints[0], false) === null, 'ohne Pins keine Ausrichtung')
}
console.log(failed ? `\n${failed} Fehler` : '\nVerbund: alles in Ordnung'); process.exit(failed ? 1 : 0)
