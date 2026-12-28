// Verbund aus mehreren Platinen: Datei, Pfade, Ausrichten gesteckter Leisten, Prüfung der Pins, die wirklich aufeinander liegen.
//   npx tsx tests/verbund.ts
import { isDeepStrictEqual } from 'node:util'
import type { Board } from '../src/core/model'
import { importKicadPcb } from '../src/core/kicad/importPcb'
import { nearBoards, systemFor } from '../src/main/userFiles'
import { bodySig } from '../src/core/modelBody'
import { rulesOf } from '../src/core/rules'
import { rotate } from '../src/core/geom'
import { cableReport } from '../src/core/system/cable'
import { findClashes } from '../src/core/system/clash'
import { systemNets } from '../src/core/system/links'
import { mergeSystem, benchDiff, benchJoin, tagsOf, type SysLink } from '../src/core/system/merge'
import { PCB_MIN, priceSystem, systemBom, systemBomCsv, systemItems } from '../src/core/system/bom'
import { systemArchive } from '../src/core/system/archive'
import { systemReport } from '../src/core/system/report'
import { runBench } from '../src/core/review/benchState'
import { judgeBench } from '../src/core/review/findings'
import { zipEntries, unpack, ZIP_LIMITS } from '../src/core/import/archive'
import { fabPackage } from '../src/core/export/fabPackage'
import { releaseBundle } from '../src/core/export/bundle'
import { loadProject, saveProject } from '../src/core/edit/project'
import { fileStep } from '../src/core/system/watch'
import { facing, absPath, fitPins, freeSpot, layoutSystem, loadSystem, partnersFor, pathKey, place, relPath, safeName, saveSystem, stackGap, type Cable, type Plug, type System } from '../src/core/system/system'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
/** Leiste cols × rows; wie in der KiCad-Bibliothek liegt die zweite Reihe bei Stiften rechts, bei Buchsen links, auf der Unterseite gespiegelt */
const NETS = ['GND', 'SDA', 'SCL', '+5V', 'TX', '+3V3', 'RX', 'EN', '+12V']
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
  ok(relPath('/x/Geraet/d.boardsys', '/x/geraet/a.boardlab') === '/x/geraet/a.boardlab' && pathKey('/x/A.boardlab') !== pathKey('/x/a.boardlab') && pathKey('C:\\x\\.\\A.boardlab') === pathKey('c:/x/a.boardlab'), 'Groß- und Kleinschreibung zählt nur dort nicht, wo sie auch das Dateisystem nicht unterscheidet')
  ok(relPath('/g/t/d.boardsys', '/g/t/../a.boardlab') === '/g/t/../a.boardlab' && relPath('/g/d.boardsys', '/g/t/../a.boardlab') === './a.boardlab' && relPath('/g/d.boardsys', './a.boardlab') === './a.boardlab', 'Umwege im Pfad täuschen keinen Ordner vor')
  ok(absPath('C:\\g\\d.boardsys', '.\\teile\\a.boardlab') === 'C:\\g\\teile\\a.boardlab' && absPath('/g/d.boardsys', 'teile/a.boardlab') === '/g/teile/a.boardlab' && absPath('C:\\g\\d.boardsys', 'D:/a.boardlab') === 'D:/a.boardlab', 'auch .\\ und ein bloßer Dateiname meinen den Ordner der Verbund-Datei')
  ok(absPath('C:\\Geraet\\ding.boardsys', './teile/a.boardlab') === 'C:\\Geraet\\teile\\a.boardlab' && absPath('/x/d.boardsys', './../../etc/a.boardlab') === '/x/etc/a.boardlab', 'zurückgerechnet, ohne aus dem Ordner zu führen')
}
{
  const s = (paths: string[]) => JSON.stringify({ boardsys: 1, boards: paths.map((path, i) => ({ id: 'p' + i, path })) }), here = process.platform === 'win32' ? 'C:\\g\\x.boardsys' : '/g/x.boardsys', dir = here.replace('x.boardsys', '')
  const n = nearBoards(here, s(['./a.boardlab', dir + 'sub/b.boardlab', dir + '../geheim.boardlab', '\\\\fremd\\frei\\c.boardlab', './notiz.txt', dir.slice(0, -1) + 'x/d.boardlab']), p => /\.boardlab$/.test(p))
  ok(n.length === 2 && /a\.boardlab$/.test(n[0]) && /b\.boardlab$/.test(n[1]), 'ohne Rückfrage nur Platinen neben der Verbund-Datei, keine fremden Ordner oder Netzadressen')
}
{
  // Fremde Kennungen: Trennzeichen und Pfade dürfen nirgends als Schlüssel oder Ordnername landen
  const s = loadSystem(JSON.stringify({ boardsys: 1, boards: [{ id: '../../evil', path: 'a', name: '...' }, { id: 'a|b:/c@d', path: 'b' }, { id: 'p1', path: 'c' }], plugs: [{ a: { board: '../../evil', ref: 'J1' }, b: { board: 'a|b:/c@d', ref: 'J2' } }], bench: { sources: { '../../evil:/+5V': 5, 'p1:/+5V': null }, loads: [{ net: '../../evil:/+5V', typ: 0.1, ref: 'R1@../../evil' }] } }))
  ok(s.boards.map(b => b.id).join() === 'p2,p3,p1' && s.plugs[0].a.board === 'p2' && s.plugs[0].b.board === 'p3' && JSON.stringify(s.bench) === '{"sources":{"p2:/+5V":5,"p1:/+5V":null},"loads":[{"net":"p2:/+5V","typ":0.1,"ref":"R1@p2"}]}', 'unbrauchbare Kennungen werden ersetzt, Verbindungen und Prüfstand ziehen mit')
  ok(safeName('..', 'x') === 'x' && safeName('../../a', 'x') === '.._.._a' && safeName('CON', 'x') === '_CON' && safeName(' Gerät: 1. ', 'x') === 'Gerät_ 1' && safeName('', 'x') === 'x', 'Namen werden zu gültigen Dateinamen')
  const c = (x: object) => loadSystem(JSON.stringify({ boardsys: 1, boards: [{ id: 'a', path: 'a' }, { id: 'b', path: 'b' }], cables: [{ a: { board: 'a', ref: 'J1' }, b: { board: 'b', ref: 'J2' }, mode: 'custom', ...x }] })).cables![0]
  ok(JSON.stringify(c({ map: { 1: '1', 2: '1', 3: '3', 4: '' } }).map) === '{"1":"1","3":"3"}', 'zwei Adern auf demselben Pin: Die zweite fällt weg'); ok(c({}).area === 0 && c({}).len === 0 && c({ area: 0.2, len: 90 }).area === 0.2, 'fehlende Länge und Ader werden nicht erfunden')
  const win = process.platform === 'win32', dir = win ? 'C:\\neu\\' : '/neu/', t = loadSystem(systemFor(dir + 'g.boardsys', saveSystem({ ...sys([]), boards: [{ ...sys([]).boards[0], path: dir + 'teile' + (win ? '\\' : '/') + 'a.boardlab' }, { ...sys([]).boards[1], path: win ? 'D:\\b.boardlab' : '/fern/b.boardlab' }] })))
  ok(t.boards[0].path === './teile/a.boardlab' && t.boards[1].path === (win ? 'D:\\b.boardlab' : '/fern/b.boardlab'), 'erst der gewählte Speicherort entscheidet, was relativ in der Datei steht')
  ok(fileStep({ board: 1, time: 5 }, 5) === null && fileStep({ board: 1, time: 5 }, 6) === 'load' && fileStep({ board: 1, time: 5 }, null) === 'gone' && fileStep({ board: 1, time: 5, gone: true }, null) === null && fileStep({ board: 1, time: 5, gone: true }, 5) === 'back', 'geänderte Dateien neu lesen, fehlende als fehlend zeigen')
  ok(fileStep({ error: 'x' }, 5) === 'load' && fileStep({ error: 'x', time: 5 }, 5) === null && fileStep({ error: 'x', time: 5 }, 7) === 'load' && fileStep({ error: 'x' }, null) === null && fileStep(undefined, 5) === null, 'nach einem Lesefehler wird es wieder versucht, eine unbrauchbare Datei erst nach einer Änderung')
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
{
  // Beide Leisten oben gezeichnet, Platine gewendet: Die Reihen liegen vertauscht, Pin 1 trifft Pin 2. Eine halbe Drehung ist nie gemeint
  const nr = [3, 4, 5, 6, 7, 20].map(cols => { const l = (name: string, lib: string) => platine(name, 60, 60, [{ ref: 'J1', lib, x: 10, y: 5, cols, rows: 2 }]), m = new Map([['a', l('a', 'PinHeader_2xN')], ['b', l('b', 'PinHeader_2xN')]]), p = layoutSystem(sys([P('J1', 'J1')]), m); return deckt(m, p) ? p.plugs[0].map!['1'] : '?' })
  ok(nr.join() === '2,2,2,2,2,2', `2 × n mit gerader und ungerader Spaltenzahl: Pin 1 trifft Pin ${nr.join(', ')}`)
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
console.log('Abgewinkelte Leisten')
{
  // Körper wie bei echten Umrissen: Stiftleiste nach rechts (+x im Bauteil), Buchse nach links
  const seit = (name: string, l: L[], k = 1): Board => { const b = platine(name, 40, 30, l); return { ...b, footprints: b.footprints.map((f, i) => { const s = /Socket/.test(l[i].lib) ? -1 : 1, q = [{ x: 1.5 * s * k, y: -1.3 }, { x: 10 * s * k, y: 8.9 }].map(p => { const w = rotate({ x: f.side === 'bottom' ? -p.x : p.x, y: p.y }, f.rot); return { x: f.at.x + w.x, y: f.at.y + w.y } }); return { ...f, graphics: [{ layer: 'F.Fab', shape: { t: 'line' as const, a: q[0], b: q[1], w: 0.1 } }] } }) } }
  const H = 'PinHeader_1x04_P2.54mm_Horizontal', S = 'PinSocket_1x04_P2.54mm_Horizontal', V = ['GND', 'SDA', 'SCL', '+5V'], W = [...V].reverse()
  const a = seit('a', [{ ref: 'J1', lib: H, x: 30, y: 8 }])
  for (const rot of [0, 90, 180, 270]) for (const side of ['F', 'B'] as const) {
    const b = seit('b', [{ ref: 'J2', lib: S, x: 12, y: 12, rot, side }]), m = new Map([['a', a], ['b', b]]), l = layoutSystem(sys([P('J1', 'J2')]), m), p = l.plugs[0], A = l.poses.get('a')!, B = l.poses.get('b')!
    const at = (x: Board, o: typeof A, n: string) => place(x, o, x.footprints[0].pads.find(q => q.num === n)!.at), d = p.map && Object.entries(p.map).map(([x, y]) => { const u = at(a, A, x), v = at(b, B, y); return Math.hypot(u.x - v.x, u.y - v.y) })
    const da = facing(a.footprints[0])!, db = facing(b.footprints[0])!, o = { x: 0, y: 0 }, vec = (x: Board, q: typeof A, v: typeof o) => { const s = place(x, q, o), e = place(x, q, v); return { x: e.x - s.x, y: e.y - s.y } }, va = vec(a, A, da), vb = vec(b, B, db), u1 = at(a, A, '1'), v1 = at(b, B, p.map?.['1'] ?? '1')
    ok(p.ok && !!p.flat && p.guess && d!.length === 4 && d!.every(x => Math.abs(x - 14) < 0.02) && Math.abs(va.x + vb.x) + Math.abs(va.y + vb.y) < 1e-3 && Math.abs((v1.x - u1.x) * va.x + (v1.y - u1.y) * va.y - 14) < 0.02 && Math.abs(B.z) < 1e-9 && B.flip === (side === 'B'), `Buchse ${rot}° ${side === 'F' ? 'oben' : 'unten'}: Platinen liegen Kante an Kante, die Stecker zeigen zueinander`)
  }
  ok(facing(platine('x', 20, 20, [{ ref: 'J1', lib: H, x: 5, y: 5 }]).footprints[0]) === null, 'ohne Umriss keine geratene Richtung')
  const b = seit('b', [{ ref: 'J2', lib: S, x: 12, y: 12, nets: W }]), k = layoutSystem(sys([P('J1', 'J2', { gap: 12 })]), new Map([['a', a], ['b', b]])).plugs[0]; ok(k.ok && !k.guess && k.gap === 12 && Object.keys(k.map!).length === 4, 'eingetragener Abstand gilt')
  ok(/senkrecht auf der anderen/.test(layoutSystem(sys([P('J1', 'J2')]), new Map([['a', a], ['b', platine('c', 20, 20, [{ ref: 'J2', lib: 'PinSocket_1x04_P2.54mm_Vertical', x: 5, y: 5 }])]])).plugs[0].why ?? ''), 'abgewinkelt auf senkrecht: gesagt statt falsch hingestellt')
}
console.log('Gemeinsame Rechnung')
{
  const teil = (ref: string, wert: string, lib: string, pads: string[], x: number, y: number) => `(footprint "${lib}" (layer "F.Cu") (at ${x} ${y}) (property "Reference" "${ref}" (at 0 0) (layer "F.SilkS")) (property "Value" "${wert}" (at 0 0) (layer "F.Fab")) ${pads.map((n, i) => `(pad "${i + 1}" smd rect (at 0 ${i * 2.54}) (size 1.7 1.7) (layers "F.Cu") (net ${NETS.indexOf(n) + 1} "${n}"))`).join(' ')})`
  const mit = (name: string, l: L[], t: string[]): Board => { const b = platine(name, 60, 40, l), x = importKicadPcb(`(kicad_pcb (version 20221018) (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (44 "Edge.Cuts" user)) (net 0 "") ${NETS.map((n, i) => `(net ${i + 1} "${n}")`).join(' ')} ${t.join('\n')})`, name); return { ...b, footprints: [...b.footprints, ...x.footprints] } }
  const V4 = ['GND', '+3V3', '+5V', 'SDA'], R = 'Resistor_SMD:R_2512_6332Metric'
  const a = mit('Haupt', [{ ref: 'J1', lib: 'PinHeader_1x02_P2.54mm', x: 5, y: 5, cols: 2, nets: ['+5V', 'GND'] }, { ref: 'J2', lib: 'PinSocket_1x04_P2.54mm', x: 30, y: 8, nets: V4 }], [teil('U1', 'AMS1117-3.3', 'Package_TO_SOT_SMD:SOT-223-3_TabPin2', ['GND', '+3V3', '+5V'], 15, 10)])
  const b = mit('Modul', [{ ref: 'J3', lib: 'PinHeader_1x04_P2.54mm', x: 30, y: 8, side: 'B', nets: V4 }], [teil('R1', '33', R, ['+3V3', 'GND'], 10, 10), teil('R2', '10', R, ['+5V', 'GND'], 20, 10)])
  const s = { ...sys([{ a: { board: 'a', ref: 'J2' }, b: { board: 'b', ref: 'J3' } }]) }; s.boards = s.boards.map((x, i) => ({ ...x, name: ['Haupt', 'Modul'][i] })); const m = new Map([['a', a], ['b', b]]), l = layoutSystem(s, m)
  const link: SysLink = { ...l.plugs[0].plug, rows: l.plugs[0].report!.rows, pitch: 2.54 }, g = mergeSystem(s, m, [link]), r = runBench({ board: g.board, state: g.base, trials: [], load: 'typ' }), v = (n: string) => r.now.nets.find(x => x.net === n)?.volts ?? NaN, i = (n: string) => Math.abs(r.now.parts.find(x => x.ref === n)?.amps ?? NaN)
  ok(r.sources.length === 1 && r.sources[0].net === 'Haupt:/+5V' && !r.now.error, 'gespeist wird nur am freien Stecker der Hauptplatine'); ok(Math.abs(i('U1@Haupt') - i('R1@Modul')) < 1e-6 && i('R1@Modul') > 0.098, 'der Regler der einen Platine versorgt die Last auf der anderen')
  const ig = i('Kontakt J2.1@Haupt'); ok(Math.abs(ig - i('R1@Modul') - i('R2@Modul')) < 1e-6 && Math.abs(v('Modul:/GND') - 0.02 * ig) < 1e-6, `Massekontakt führt beide Ströme zurück (${(ig * 1000).toFixed(0)} mA) und hebt die Masse des Moduls um ${(v('Modul:/GND') * 1000).toFixed(1)} mV`)
  const c: Cable = { ...link, mode: 'straight', len: 1000, area: 0.14 } as Cable, k = mergeSystem(s, m, [{ a: link.a, b: link.b, rows: cableReport(a, b, c, 'Modul').rows, pitch: 2.54, cable: c }]), q = runBench({ board: k.board, state: k.base, trials: [], load: 'typ' }), kg = Math.abs(q.now.parts.find(x => x.ref === 'Ader J2.1@Haupt')!.amps!)
  ok(Math.abs(q.now.nets.find(x => x.net === 'Modul:/GND')!.volts - (0.138 + 0.04) * kg) < 1e-6, 'Kabel: Ader und zwei Kontakte zählen'); ok(q.now.stress.find(x => x.ref === 'Ader J2.1@Haupt')?.limit === 2 && r.now.stress.find(x => x.ref === 'Kontakt J2.1@Haupt')?.limit === 3, 'Strom je Ader und je Kontakt hat seine Grenze')
  const voll = mergeSystem(s, new Map([['a', a], ['b', { ...b, footprints: b.footprints.map(f => f.ref === 'R2' ? { ...f, value: '1' } : f) }]]), [link]), j = judgeBench({ board: voll.board, state: voll.base, trials: [], load: 'typ', noCopper: true }); ok(j.findings.some(f => f.state === 'error' && /Kontakt J2/.test(f.title + f.text)) && !j.findings.some(f => f.area === 'Kupfer'), 'überlasteter Kontakt ist ein Befund, Kupfer wird hier nicht beurteilt')
  // Beide Platinen haben im eigenen Prüfstand eine Einspeisung
  const eigen = mergeSystem(s, new Map([['a', a], ['b', { ...b, bench: { sources: { '+3V3': 3.3, '+5V': 5 }, loads: [{ net: '+3V3', typ: 0.2 }] } }]]), [link]); ok(eigen.base.sources?.['Modul:/+3V3'] === null && eigen.base.sources?.['Modul:/+5V'] === null && eigen.notes.length === 2 && eigen.base.loads?.[0].net === 'Modul:/+3V3', 'was die Hauptplatine speist, bekommt am Modul keine zweite Quelle; Lasten bleiben')
  const zwei = tagsOf({ boards: [{ ...s.boards[0], name: 'Mein Modul/1' }, { ...s.boards[1], name: 'Mein Modul 1' }] }); ok([...zwei.values()].join() === 'Mein_Modul_1,Mein_Modul_1_2', 'gleich klingende Namen bleiben auseinander')
  const next = { sources: { ...eigen.base.sources, 'Haupt:/+5V': 5.2 }, loads: [{ net: 'Modul:/+5V', typ: 0.1, ref: 'R2@Modul' }] }, d = benchDiff(eigen.base, next, eigen.tags)!; ok(d.sources?.['a:/+5V'] === 5.2 && Object.keys(d.sources).length === 1 && d.loads?.length === 2 && d.loads[0].ref === 'R2@b', 'gespeichert wird nur die Abweichung, mit der Kennung der Platine')
  const neu = new Map([['a', 'Neu'], ['b', 'Modul']]), z = benchJoin({ ...eigen.base }, d, neu); ok(z.sources?.['Neu:/+5V'] === 5.2 && z.loads?.length === 1 && z.loads[0].ref === 'R2@Modul', 'nach dem Umbenennen gelten die Angaben weiter, die entfernte Last bleibt entfernt')
  const weg = benchDiff({ sources: { 'Haupt:/+5V': 5, 'Modul:/+5V': null }, ambient: 40 }, { sources: { 'Modul:/+5V': null } }, eigen.tags)!, da = benchJoin({ sources: { 'Haupt:/+5V': 5, 'Modul:/+5V': null }, ambient: 40 }, weg, eigen.tags)
  ok(JSON.stringify(weg.sources) === '{"a:/+5V":null}' && da.sources!['Haupt:/+5V'] === null && da.ambient === 25, 'eine entfernte Quelle und eine entfernte Umgebungstemperatur kommen nicht wieder'); ok(benchDiff(eigen.base, eigen.base, eigen.tags) === undefined, 'ohne Abweichung steht nichts in der Datei')
  const ohne = mergeSystem(s, m, [{ a: link.a, b: link.b, rows: link.rows, pitch: 2.54, cable: { ...c, area: 0.2 } }]); ok(ohne.open.length === 1 && /nur die Steckkontakte/.test(ohne.open[0]) && !k.open.length, 'Kabel ohne bekannte Ader: verbunden, aber als ungerechnet gemeldet')
  const mb = { ...s, bench: d }; ok(isDeepStrictEqual(loadSystem(saveSystem(mb)).bench, d), 'der Prüfstand übersteht Speichern und Laden')
}
console.log('Stückliste und Archiv')
{
  const nr = (b: Board, w: Record<string, [string, string]>): Board => ({ ...b, footprints: b.footprints.map(f => w[f.ref] ? { ...f, value: w[f.ref][0], props: { ...f.props, LCSC: w[f.ref][1] } } : f) }), L = (...r: string[]): L[] => r.map((ref, i) => ({ ref, lib: 'R_0805', x: 5 + 8 * i, y: 5, cols: 2 }))
  const a = nr(platine('a', 50, 30, L('R1', 'R2', 'C1')), { R1: ['10k', 'C100'], R2: ['10k', 'C100'], C1: ['100n', 'C200'] }), b = nr(platine('b', 50, 30, L('R1', 'C5', 'D1')), { R1: ['10k', 'C100'], C5: ['100nF', 'C200'] })
  const s: System = { name: 'Gerät: 1', boards: ['Haupt', 'Modul', 'Modul rechts'].map((name, i) => ({ id: 'p' + i, name, path: i ? 'C:\\x\\M.boardlab' : 'C:\\x\\h.boardlab', pose: { x: 0, y: 0, z: 0, rot: 0, flip: false } })), plugs: [] }, m = new Map([['p0', a], ['p1', b], ['p2', b]]), it = systemItems(s, m), l = systemBom(it)
  ok(it.length === 2 && it[1].ids.join() === 'p1,p2', 'zweimal dieselbe Datei ist eine Platine mit doppelter Stückzahl'); const r = l.find(x => x.lcsc === 'C100')!, k = l.find(x => x.lcsc === 'C200')!
  ok(r.count === 4 && r.refs.length === 4 && r.per[1].times === 2 && k.count === 3 && k.also?.join() === '100nF', 'gleiche Bestellnummer: eine Zeile, Stück je Gerät stimmt'); ok(l.some(x => !x.lcsc && x.count === 2), 'Teile ohne Nummer stehen auch darin')
  const p = priceSystem(it, l, 10, c => ({ prices: [{ qty: 1, price: 1 }, { qty: 40, price: 0.5 }], jlc: c === 'C100' ? 'extended' : 'basic' })); ok(Math.abs(p.parts - (40 * 0.5 + 30 * 1)) < 1e-9 && p.fee === 6, 'Staffel nach der ganzen Menge, Rüstgebühr je Platine'); ok(p.pcbs[1].need === 20 && priceSystem(it, l, 1, () => undefined).pcbs[0].order === PCB_MIN, 'Platinen: Bedarf und Mindestmenge')
  const hst = (b: Board, w: Record<string, Record<string, string>>): Board => ({ ...b, footprints: b.footprints.map(f => w[f.ref] ? { ...f, props: { ...f.props, ...w[f.ref] } } : f) }), x1 = hst(platine('x', 50, 30, L('R1')), { R1: { LCSC: 'C300', MPN: 'RC0805-1K' } }), x2 = hst(platine('y', 50, 30, L('R7')), { R7: { MPN: 'rc0805-1k' } }), x3 = hst(platine('z', 50, 30, L('R9')), { R9: { LCSC: 'C301', MPN: 'RC0805-1K' } })
  const bl = (...q: Board[]) => systemBom(systemItems({ boards: q.map((_, i) => ({ id: 'q' + i, name: 'P' + i, path: `C:\\x\\${i}.boardlab`, pose: { x: 0, y: 0, z: 0, rot: 0, flip: false } })) }, new Map(q.map((b, i) => ['q' + i, b]))))
  ok(bl(x2, x1).length === 1 && bl(x2, x1)[0].lcsc === 'C300' && bl(x2, x1)[0].count === 2 && bl(x1, x2).length === 1, 'gleiche Teilenummer, nur auf einer Platine mit LCSC-Nummer: eine Zeile'); ok(bl(x1, x3, x2).length === 3, 'dieselbe Teilenummer unter zwei LCSC-Nummern: nicht geraten')
  const t = systemBomCsv(l, it, 10, []); ok(t.includes('"Stück für 10 Geräte"') && /"C100";"";"4";"40";"R1 R2";"R1"/.test(t) && t.includes('Leiterplatte Modul'), 'Tabelle mit Spalte je Platine')
  const pk = await fabPackage(a, { dx: 0.2, date: new Date(2026, 0, 1) }), bu = await releaseBundle(pk, { rev: 'A', date: new Date(2026, 0, 1) }), arch = await systemArchive(s, [{ item: it[0], project: saveProject(a), bundle: bu.zip }, { item: it[1], project: saveProject(b), stop: 'Umriss fehlt' }], { 'Stueckliste_gesamt.csv': t }, new Date(2026, 0, 1))
  const budget = { left: ZIP_LIMITS.total }, read = new Map(zipEntries(arch.zip).map(f => [f.name, unpack(arch.zip, f, budget)])), txt = (n: string) => new TextDecoder().decode(read.get(n)), back = loadSystem(txt('Gerät_ 1.boardsys'))
  ok(back.boards.map(x => x.path).join() === './Projekte/Haupt.boardlab,./Projekte/Modul.boardlab,./Projekte/Modul.boardlab' && loadProject(txt('Projekte/Haupt.boardlab')).footprints.length === 3, 'Verbund-Datei verweist auf die Platinen im Archiv, und die lassen sich laden')
  ok([...read.keys()].some(n => /^Platinen\/Haupt\/Fertigung\/.*_Gerber\.zip$/.test(n)) && /Umriss fehlt/.test(txt('Platinen/Modul/NICHT_BESTELLEN.txt')) && !!read.get('SHA256SUMS.txt'), 'Bestellpaket je Platine; ohne Paket steht der Grund da')
  const boese = systemItems({ boards: [{ ...s.boards[0], id: '../../evil', name: '...' }, { ...s.boards[1], name: '../../evil' }] }, new Map([['../../evil', a], ['p1', b]])), flucht = await systemArchive({ ...s, name: '../weg' }, boese.map(item => ({ item: { ...item, name: item.name + '/../../../x' }, project: '{}', stop: '-' })), {}, new Date(2026, 0, 1)), texte = await systemArchive(s, [], { '../x.txt': '' }, new Date(2026, 0, 1)).then(() => '', e => (e as Error).message)
  ok(boese.every(i => !/[\\/]/.test(i.name) && !/^\.*$/.test(i.name)) && flucht.files.every(n => !n.split('/').includes('..') && !n.startsWith('/')) && /führt aus dem Archiv/.test(texte), `Namen führen nie aus dem Archiv heraus (${boese.map(i => i.name).join(', ')})`)
  const here = process.platform === 'win32' ? 'C:\\g\\G.boardsys' : '/g/G.boardsys'; ok(nearBoards(here, txt('Gerät_ 1.boardsys'), p => /\.boardlab$/.test(p)).length >= 2, 'entpackt öffnet sich der Verbund ohne Rückfrage')
  const lay = layoutSystem(s, m), rep = systemReport({ sys: s, lay, cables: [], clash: null, nets: systemNets([], x => x), missing: ['Anzeige'], orders: [{ name: 'Haupt', state: 'bereit' }], date: new Date(2026, 0, 1) }); ok(/Nicht geladen .*Anzeige/.test(rep) && /## Zusammenstöße\n\nNicht geprüft/.test(rep), 'Bericht nennt Fehlendes und Ungeprüftes')
}
console.log('Kabel')
{
  const V4 = ['GND', '+5V', 'SDA', 'SCL']
  const a = platine('a', 50, 40, [{ ref: 'J1', lib: 'JST_XH_B4B-XH-A', x: 10, y: 8, nets: V4 }, { ref: 'J8', lib: 'JST_XH_B4B-XH-A', x: 30, y: 8, nets: V4 }]), b = platine('b', 50, 40, [{ ref: 'J2', lib: 'JST_XH_B4B-XH-A', x: 10, y: 8, nets: V4 }, { ref: 'J9', lib: 'JST_XH_B4B-XH-A', x: 30, y: 8, nets: V4 }])
  const strom = (x: Board, i: number): Board => ({ ...x, rules: { ...rulesOf(x), netCurrent: { ...rulesOf(x).netCurrent, '+5V': i } } }), K = (o: Partial<Cable> = {}): Cable => ({ a: { board: 'a', ref: 'J1' }, b: { board: 'b', ref: 'J2' }, mode: 'straight', len: 1000, area: 0.25, ...o })
  const s1 = { ...sys([]), cables: [K({ mode: 'custom', map: { '1': '1' } })] }; ok(isDeepStrictEqual(loadSystem(saveSystem(s1)), s1), 'Kabel überstehen Speichern und Laden')
  const r = cableReport(strom(a, 1), b, K(), 'B'), v = r.supplies[0]; ok(Math.abs(v.total! - (0.158 + 4 * 0.02)) < 1e-6 && v.level === 'warn' && Math.abs(v.pct! - 4.76) < 0.01, `1 m, 0,25 mm², 1 A hin und zurück, je Ader zwei Kontakte: ${v.text}`)
  ok(cableReport(strom(a, 1), b, K({ len: 300 }), 'B').supplies[0].level === 'ok', '30 cm: unter 3 %'); ok(cableReport(strom(a, 5), b, K({ len: 100 }), 'B').notes.some(n => /Ader 2 .*5 A über dem Richtwert 4 A/.test(n.text)), 'zu viel Strom für die Ader')
  ok(/nicht geprüft/.test(cableReport(a, b, K(), 'B').supplies[0].text) && cableReport(a, b, K(), 'B').supplies[0].level === 'info', 'ohne Strom: nicht geprüft statt in Ordnung')
  ok(cableReport(strom(a, 1), b, K({ mode: 'reverse' }), 'B').counts.error > 0, 'verdrehtes Kabel meldet Fehler'); ok(cableReport(a, b, K({ mode: 'custom', map: { '2': '2', '3': '3' } }), 'B').notes.some(n => n.level === 'error' && /keine Masse/.test(n.text)), 'Versorgung ohne Masse im Kabel')
  ok(cableReport(a, b, K({ len: 50 }), 'B', 80).notes.some(n => /zu kurz/.test(n.text)) && !cableReport(a, b, K(), 'B', 80).notes.some(n => /zu kurz/.test(n.text)), 'zu kurzes Kabel')
  const fremd = cableReport(strom(a, 9), b, K({ area: 0.2 }), 'B'), leer = cableReport(strom(a, 9), b, K({ area: 0 }), 'B'); ok(fremd.supplies[0].total === undefined && fremd.supplies[0].level === 'info' && fremd.notes.some(n => n.level === 'warn' && /0,2 mm² ist kein Wert.*nicht geprüft/.test(n.text)) && leer.notes.some(n => /Querschnitt der Adern fehlt/.test(n.text)), 'unbekannter Querschnitt: nachgefragt statt mit einem anderen gerechnet')
  {
    // A speist 5 V, B speist 3,3 V zurück: In der Masse fließt nur der Unterschied
    const zwei = ['GND', '+5V', '+3V3', 'SDA'], regler = (n: string) => importKicadPcb(`(kicad_pcb (version 20221018) (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (44 "Edge.Cuts" user)) (net 0 "") ${NETS.map((x, i) => `(net ${i + 1} "${x}")`).join(' ')} (footprint "Package_TO_SOT_SMD:SOT-223-3_TabPin2" (layer "F.Cu") (at 30 30) (property "Reference" "U1" (at 0 0) (layer "F.SilkS")) (property "Value" "${n === '+5V' ? 'AMS1117-5.0' : 'AMS1117-3.3'}" (at 0 0) (layer "F.Fab")) ${['GND', n, 'EN'].map((x, i) => `(pad "${i + 1}" smd rect (at 0 ${i * 2.3}) (size 2 1.5) (layers "F.Cu") (net ${NETS.indexOf(x) + 1} "${x}"))`).join(' ')}))`, 'r').footprints[0]
    const mk = (ref: string, n: string | null): Board => { const x = platine(ref, 50, 40, [{ ref, lib: 'JST_XH_B4B-XH-A', x: 10, y: 8, nets: zwei }, { ref: 'J8', lib: 'JST_XH_B4B-XH-A', x: 30, y: 8, nets: zwei }]); return { ...x, footprints: n ? [...x.footprints, regler(n)] : x.footprints, rules: { ...rulesOf(x), netCurrent: { ...rulesOf(x).netCurrent, '+5V': 1, '+3V3': 0.4 } } } }
    const gegen = cableReport(mk('J1', '+5V'), mk('J2', '+3V3'), K(), 'B'), offen = cableReport(mk('J1', null), mk('J2', null), K(), 'B'), R = 0.079 + 0.04, m = (r: typeof gegen) => r.wires.find(w => w.net === 'GND')!.amps!, v5 = (r: typeof gegen, n = '+5V') => r.supplies.find(x => x.net === n)!
    ok(Math.abs(m(gegen) - 0.6) < 1e-9 && Math.abs(v5(gegen).total! - R * 1.6) < 1e-9 && Math.abs(v5(gegen, '+3V3').total! - R * (0.4 - 0.6)) < 1e-9 && /zu viel/.test(v5(gegen, '+3V3').text), `gegenläufige Versorgungen: ${m(gegen)} A in der Masse. ${gegen.supplies.map(x => x.text).join(' | ')}`)
    ok(Math.abs(m(offen) - 1.4) < 1e-9 && Math.abs(v5(offen).total! - R * 2.4) < 1e-9 && /Richtung der Ströme nicht bekannt/.test(v5(offen).text), 'Richtung unbekannt: ungünstigster Fall, und das steht dabei')
    // Drei Versorgungen, eine ohne bekannte Richtung: Das Ergebnis darf nicht davon abhängen, welche zuerst kommt
    const drei = (l: string[]) => { const n = ['GND', ...l], side = (ref: string, von: string): Board => { const x = platine(ref, 50, 40, [{ ref, lib: 'JST_XH_B4B-XH-A', x: 10, y: 8, nets: n }, { ref: 'J8', lib: 'JST_XH_B4B-XH-A', x: 30, y: 8, nets: n }]); return { ...x, footprints: [...x.footprints, regler(von)], rules: { ...rulesOf(x), netCurrent: { ...rulesOf(x).netCurrent, '+5V': 2, '+3V3': 3, '+12V': 1 } } } }; return cableReport(side('J1', '+5V'), side('J2', '+3V3'), K(), 'B') }
    const eins = drei(['+5V', '+3V3', '+12V']), um = drei(['+3V3', '+5V', '+12V']); ok(Math.abs(m(eins) - 2) < 1e-9 && Math.abs(m(um) - 2) < 1e-9, `2 A hin, 3 A zurück, 1 A ohne Richtung: ${m(eins)} und ${m(um)} A in der Masse`)
  }
  const rows = (x: Board, y: Board, c: Cable) => cableReport(x, y, c, 'B').rows, nm = (i: string) => i.toUpperCase()
  const nurSig = systemNets([{ ...K(), rows: rows(a, b, K({ mode: 'custom', map: { '3': '3', '4': '4' } })) }], nm); ok(nurSig.findings.length === 1 && /keine gemeinsame Masse/.test(nurSig.findings[0].text), 'Signale ohne gemeinsame Masse'); ok(!systemNets([{ ...K(), rows: rows(a, b, K()) }], nm).findings.length, 'mit Masse: nichts zu melden')
  // A 5 V – B reicht durch ein Signalnetz – C 3,3 V: Nachbarn sehen nur Versorgung auf Signal
  const fn = (kind: 'supply' | 'signal' | 'gnd', net: string, x?: number) => ({ kind, net, v: x, pinsOfNet: 1 }), e = (board: string) => ({ board, ref: 'J' }), row = (fa: ReturnType<typeof fn>, fb: ReturnType<typeof fn>) => ({ a: '1', b: '1', fa, fb, level: 'ok' as const, text: '' })
  const ueber = systemNets([{ a: e('a'), b: e('b'), rows: [row(fn('supply', '+5V', 5), fn('signal', 'X')), row(fn('gnd', 'GND'), fn('gnd', 'GND'))] }, { a: e('b'), b: e('c'), rows: [row(fn('signal', 'X'), fn('supply', '+3V3', 3.3)), row(fn('gnd', 'GND'), fn('gnd', 'GND'))] }], nm)
  const minus = (x: number, y: number) => systemNets([{ a: e('a'), b: e('b'), rows: [row(fn('supply', 'V-', x), fn('signal', 'X')), row(fn('gnd', 'GND'), fn('gnd', 'GND'))] }, { a: e('b'), b: e('c'), rows: [row(fn('signal', 'X'), fn('supply', 'VEE', y)), row(fn('gnd', 'GND'), fn('gnd', 'GND'))] }], nm).findings.length
  ok(!minus(-12, -11.5) && minus(-12, -5) === 1 && minus(-5, 5) === 1 && !minus(12, 11.5), 'negative Spannungen haben dieselbe Toleranz wie positive')
  ok(ueber.findings.length === 1 && /C \+3V3 mit 3,3 V an A \+5V mit 5 V/.test(ueber.findings[0].text) && ueber.nets[0].members.length === 3, 'Spannungskonflikt erst über die dritte Platine')
}
console.log('Zusammenstöße')
{
  const teil = (b: Board, ref: string, x: number, y: number, h: number, gemessen = true): Board => { const f = { ...b.footprints[0], ref, lib: 'X:Turm', value: 'Turm', models: [], at: { x, y }, rot: 0, side: 'top' as const, pads: [], props: {} } as Board['footprints'][number]; return { ...b, footprints: [...b.footprints, gemessen ? { ...f, body: { sig: bodySig(f), minX: -2, minY: -2, maxX: 2, maxY: 2, z0: 0, z1: h } } : f] } }
  const oben = platine('oben', 40, 30, [{ ref: 'J2', lib: 'PinHeader_1x04_P2.54mm_Vertical', x: 10, y: 8, side: 'B' }]), run = (u: Board, o: Board, p = P('J1', 'J2')) => { const m = new Map([['a', u], ['b', o]]), s = sys([p]); return findClashes(s, m, layoutSystem(s, m)) }
  const frei = run(teil(unten, 'C1', 20, 15, 8), oben), hoch = run(teil(unten, 'C1', 20, 15, 14), oben), neben = run(teil(unten, 'C1', 48, 36, 14), oben)
  ok(!frei.list.length && frei.bodies > 3, `8 mm hoch unter 11 mm Abstand: frei (${frei.bodies} Körper verglichen)`)
  ok(hoch.list.length === 1 && hoch.list[0].a.ref === 'C1' && hoch.list[0].b.ref === '' && Math.abs(hoch.list[0].depth - 1.6) < 0.01, '14 mm hoch: stößt durch die obere Platine')
  ok(hoch.list[0].guess && hoch.gapGuess && !run(teil(unten, 'C1', 20, 15, 14), oben, P('J1', 'J2', { gap: 11 })).list[0].guess, 'mit Richtwert für den Abstand nur geschätzt, mit eingetragenem Abstand sicher'); ok(!neben.list.length, 'neben der oberen Platine: frei')
  // Schräg im Raum überdecken sich die Hüllrechtecke weit, die Körper aber nur um den angegebenen Betrag
  const schraeg = (ov: number) => { const q = rotate({ x: 17 + 20 - ov, y: 0 }, 45), s: System = { name: 'T', plugs: [], boards: [{ id: 'a', path: 'a', pose: { x: 0, y: 0, z: 0, rot: 45, flip: false } }, { id: 'b', path: 'b', pose: { x: q.x, y: q.y, z: 9, rot: 45, flip: false } }] }, m = new Map([['a', teil(unten, 'C1', 40, 20, 14)], ['b', platine('leer', 40, 30, [])]]); return findClashes(s, m, layoutSystem(s, m)).list.filter(c => c.a.ref === 'C1').length }
  ok(schraeg(0.05) === 0 && schraeg(0.3) === 1 && schraeg(-0.05) === 0, 'Berührung unter 0,1 mm zählt auch bei schräger Lage nicht')
  // Dritte Platine 4 mm über einer, deren Stiftleiste oben gezeichnet, aber nach unten durchgesteckt ist
  const auf = platine('auf', 40, 30, [{ ref: 'J2', lib: 'PinHeader_1x04_P2.54mm_Vertical', x: 5, y: 5 }]), drei = (through?: 'b') => { const m = new Map([['a', unten], ['b', auf], ['c', platine('c', 60, 60, [])]]), s = sys([P('J1', 'J2', { gap: 11, ...(through ? { through } : {}) })], 3), z = layoutSystem(s, m).poses.get('b')!; s.boards[2].pose = { ...z, z: z.z + 1.6 + 4 }; return findClashes(s, m, layoutSystem(s, m)).list.filter(c => c.a.ref === 'J2' || c.b.ref === 'J2').length }
  ok(drei('b') === 0 && drei() === 0 && run(unten, auf, P('J1', 'J2', { gap: 11, through: 'b' })).list.length === 0, 'durchgesteckte Leiste: Ihr Körper sitzt unter der Platine, nicht darüber')
  const elko = teil(unten, 'C1', 20, 15, 14), ek = { ...elko, footprints: elko.footprints.map(f => { if (f.ref !== 'C1') return f; const g = { ...f, lib: 'Capacitor_THT:CP_Radial_D10.0mm_P5.00mm', value: '100u', models: [{ path: 'CP_Radial_D10.0mm_P5.00mm.wrl', offset: [0, 0, 0], scale: [1, 1, 1], rotate: [0, 0, 0] }] } as Board['footprints'][number]; return { ...g, body: { ...f.body!, minX: -5, minY: -5, maxX: 5, maxY: 5, sig: bodySig(g) } } }) }
  const eg = run(ek, oben, P('J1', 'J2', { gap: 8 })).list.find(c => c.a.ref === 'C1' || c.b.ref === 'C1'); ok(eg?.guess === true, 'Elko ohne genannte Höhe: Zusammenstoß nur vermutet')
  const z2 = platine('z', 50, 40, [{ ref: 'J2', lib: 'PinHeader_1x04_P2.54mm', x: 40, y: 8, side: 'B' }, { ref: 'J6', lib: 'PinHeader_1x04_P2.54mm', x: 10, y: 8, side: 'B' }]), halb = run(unten, z2, P('J1', 'J6'))
  ok(halb.open.length === 1 && halb.open[0].a.ref === 'J5' && halb.open[0].b.ref === 'J2' && !halb.list.length && !frei.open.length, 'zweite Leiste liegt auf, ist aber nicht verbunden: Vorschlag statt Zusammenstoß')
  const lose = { ...z2, footprints: z2.footprints.map(f => f.ref === 'J2' ? { ...f, dnp: true } : f) }; ok(!run(unten, lose, P('J1', 'J6')).open.length, 'nicht bestückte Leisten werden nicht zum Verbinden vorgeschlagen')
  const lang = teil(oben, 'C9', 20, 15, 4), zwei = run(teil(unten, 'C1', 20, 15, 8), { ...lang, footprints: lang.footprints.map(f => { if (f.ref !== 'C9') return f; const g = { ...f, side: 'bottom' as const }; return { ...g, body: { ...g.body!, sig: bodySig(g) } } }) })
  ok(zwei.list.some(c => c.a.ref === 'C1' && c.b.ref === 'C9' && Math.abs(c.depth - 1) < 0.01), 'zwei Bauteile, die sich zwischen den Platinen treffen')
  const m = new Map([['a', unten], ['b', oben]]), s0: System = { ...sys([]), boards: sys([]).boards.map(b => ({ ...b, pose: { x: 0, y: 0, z: 0, rot: 0, flip: false } })) }; ok(findClashes(s0, m, layoutSystem(s0, m)).list.some(c => !c.a.ref && !c.b.ref), 'zwei Platinen am selben Ort')
}
console.log(failed ? `\n${failed} Fehler` : '\nVerbund: alles in Ordnung'); process.exit(failed ? 1 : 0)
