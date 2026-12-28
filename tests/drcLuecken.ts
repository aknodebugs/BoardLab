// Regelprüfung an der Fräskontur, an Löchern ohne Kupfer, an Sperrbereichen unter Bauteilen und am empfohlenen Randabstand:
//   npx tsx tests/drcLuecken.ts
import { emptyBoard } from '../src/core/schematic/toBoard'
import type { Board, Footprint, Pad, Track, Vec2 } from '../src/core/model'
import { defaultRules, withReserve } from '../src/core/rules'
import { runDrc } from '../src/core/drc'
import { readProRules } from '../src/core/easyeda/proRules'
import { addRect, sketchToOutline } from '../src/core/sketch/build'
import { emptySketch } from '../src/core/sketch/sketch'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const P = (x: number, y: number): Vec2 => ({ x, y }), box = (x: number, y: number, w: number, h: number) => [P(x, y), P(x + w, y), P(x + w, y + h), P(x, y + h)], round = (x: number, y: number, r: number) => Array.from({ length: 48 }, (_, i) => P(x + r * Math.cos(i * Math.PI / 24), y + r * Math.sin(i * Math.PI / 24)))
const pad = (num: string, x: number, y: number, net: number, w = 1, h = 1, o: Partial<Pad> = {}): Pad => ({ num, type: 'smd', shape: 'rect', at: P(x, y), local: P(x, y), rot: 0, size: P(w, h), rratio: 0, layers: ['F.Cu', 'F.Mask', 'F.Paste'], net, ...o })
const part = (ref: string, pads: Pad[], o: Partial<Footprint> = {}): Footprint => ({ ref, value: '', lib: '', at: { ...pads[0].at }, rot: 0, side: 'top', pads, graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: false, ...o })
const hole = (ref: string, x: number, y: number, d: number, o: Partial<Pad['drill'] & object> = {}) => part(ref, [pad('', x, y, 0, d, d, { type: 'np_thru', shape: 'circle', drill: { d, ...o }, layers: ['F.Cu', 'B.Cu', 'F.Mask', 'B.Mask'] })])
const board = (...cuts: Vec2[][]): Board => { const b = emptyBoard('Kontur', 40, 30); b.nets = ['', 'A', 'B']; b.rules = defaultRules(b); b.outline = [...b.outline, ...cuts]; return b }
const found = (b: Board, re: RegExp) => runDrc(b).violations.filter(v => re.test(v.text)), all = (b: Board) => runDrc(b).violations

console.log('Fräskontur')
ok(!all(board()).length && !all(board(box(10, 10, 6, 4), round(25, 15, 2))).length, 'glatte Platine und übliche Ausschnitte: nichts zu melden')
ok(!all({ ...board(), outline: [round(20, 15, 14)], bbox: { minX: 6, maxX: 34, minY: 1, maxY: 29 } }).length && !all({ ...board(), outline: [[P(0, 0), P(40, 0), P(0, 30)]] }).length, 'runder Umriss und spitze Ecken zählen nicht als schmaler Steg')
{
  const s = (w: number) => found(board(box(10, 10, 10, w)), /Ausschnitt ist an der engsten Stelle/)
  ok(s(0.3)[0]?.severity === 'error' && Math.abs(s(0.3)[0].value! - 0.3) < 0.02 && s(0.9)[0]?.severity === 'warn' && !s(1).length, `Schlitz schmaler als der Fräser: ${s(0.3)[0]?.text}`)
  const key = [...box(10, 10, 4, 4).slice(0, 2), P(14, 11.8), P(20, 11.8), P(20, 12.2), P(14, 12.2), P(14, 14), P(10, 14)]
  ok(Math.abs((found(board(key), /engsten Stelle/)[0]?.value ?? 9) - 0.4) < 0.02, 'auch, wenn nur ein Teil des Ausschnitts zu schmal ist')
  ok(found(board(round(10, 10, 0.2)), /rundes Loch/).length === 1 && !all(board(round(10, 10, 0.3))).length, 'ein rundes Loch in der Kontur misst sich an der kleinsten Bohrung ohne Kupfer')
}
{
  const rim = (...l: [number, number][]) => found({ ...board(), outline: [[P(0, 0), ...l.map(q => P(...q)), P(40, 0), P(40, 30), P(0, 30)]] }, /Einschnitt im Platinenrand|Kerbe/), notch = (w: number, d: number) => rim([20 - w / 2, 0], [20 - w / 2, d], [20 + w / 2, d], [20 + w / 2, 0])
  ok([[0.5, 1.4], [0.8, 1.2]].every(([w, d]) => notch(w, d).length === 1 && notch(w, d)[0].severity === 'warn') && !notch(0.5, 0.5).length, `kurze Kerbe schmaler als der Fräser: ${notch(0.5, 1.4)[0]?.text}`)
  ok(Math.abs(notch(0.5, 5)[0]?.value! - 0.5) < 0.02 && notch(0.5, 5)[0].severity === 'error' && notch(0.8, 5)[0]?.severity === 'warn' && !notch(1, 5).length && !notch(1, 1.4).length, 'langer Einschnitt: Breite stimmt, genau 1 mm ist erlaubt')
  ok(rim([10, 0], [10, 5], [10.9, 5], [10.9, 0], [30, 0], [30, 1.4], [30.5, 1.4], [30.5, 0]).length === 2, 'langer Einschnitt und kurze Kerbe: beide gemeldet')
  ok(!rim([15, 0], [20, 5], [25, 0]).length && !rim([18.66, 0], [20, 5], [21.34, 0]).length && !found({ ...board(), outline: [[P(0, 0), P(40, 0), P(40, 15), P(20, 15), P(20, 30), P(0, 30)]] }, /Einschnitt|Kerbe/).length, 'Innenecken, auch spitze, sind keine Kerbe')
}
ok(found(board(box(0.2, 10, 5, 3)), /Steg der Platine/)[0]?.severity === 'warn' && found(board(box(0.2, 10, 5, 3)), /Steg der Platine/)[0].value === 0.2 && !found(board(box(0.6, 10, 5, 3)), /Steg/).length, 'dünner Steg zum Rand')
ok(found(board(box(10, 10, 5, 5), box(15.2, 10, 5, 5)), /Steg der Platine/).length === 1, 'dünner Steg zwischen zwei Ausschnitten')
ok(found({ ...board(), outline: [[P(0, 0), P(19, 0), P(19, 14.8), P(21, 14.8), P(21, 0), P(40, 0), P(40, 30), P(21, 30), P(21, 15), P(19, 15), P(19, 30), P(0, 30)]] }, /Steg der Platine/).length === 1, 'zwei Hälften, die nur an einem Hals von 0,2 mm hängen')
ok(found(board(box(-2, 10, 5, 3)), /ragt über den Platinenrand/)[0]?.severity === 'error' && found(board(box(10, 10, 5, 5), box(14, 12, 6, 6)), /überlappen sich/)[0]?.severity === 'error', 'Ausschnitt über den Rand und zwei überlappende Ausschnitte sind Fehler')
{
  let s = emptySketch(); for (const r of [[0, 0, 40, 30], [30, 5, 60, 10], [5, 15, 15, 20], [12, 18, 20, 25]]) { const n = addRect(s, P(r[0], r[1]), P(r[2], r[3])) as unknown; s = ((n as { sketch?: typeof s }).sketch ?? n) as typeof s }
  const r = sketchToOutline(board(), s)
  ok(r.ok && r.board.outline.length === 2 && /zusammengefasst/.test(r.text) && !found(r.board, /überlappen|ragt über/).length, `Skizze mit überstehendem und sich schneidenden Ausschnitten: ${r.text}`)
}

console.log('Löcher ohne Kupfer an der Kante')
{
  const at = (f: Footprint, ...cuts: Vec2[][]) => { const b = board(...cuts); b.footprints = [f]; return found(b, /Platinenkante/) }
  ok(/bleiben 0,1 mm/.test(at(hole('H1', 0.6, 15, 1))[0]?.text ?? '') && /schneidet/.test(at(hole('H1', 0.3, 15, 1))[0]?.text ?? '') && /schneidet/.test(at(hole('H1', 15.2, 12, 1), box(10, 10, 5, 5))[0]?.text ?? ''), 'zu nah, angeschnitten und an einem Ausschnitt')
  ok(!at(hole('H1', 3, 3, 3.2)).length && at(hole('H1', 3, 3, 3.2))[0] === undefined, 'übliches Befestigungsloch 1,4 mm vor der Kante: keine Meldung')
  ok(at(part('X1', [0, 1, 2, 3, 4].map(i => hole('', i * 0.8 + 10, 0, 0.5).pads[0]))).length === 0, 'Lochreihe eines Abbrechstegs sitzt absichtlich auf der Kante')
}

console.log('Sperrbereich ganz unter einem Bauteil')
{
  const b = board(), yard = (x0: number, y0: number, x1: number, y1: number) => box(x0, y0, x1 - x0, y1 - y0).map((p, i, l) => ({ layer: 'F.CrtYd', shape: { t: 'line' as const, a: p, b: l[(i + 1) % 4], w: 0.05 } }))
  b.footprints = [part('U1', [pad('1', 10, 10, 1), pad('2', 20, 10, 2)], { at: P(15, 10), graphics: yard(8, 4, 22, 16) })]
  const at = (poly: Vec2[]) => found({ ...b, pourCutouts: [{ layer: 'F.Cu', poly, bans: ['part'] }] }, /Sperrbereich für Bauteile/).length
  ok(at(box(14, 9, 2, 2)) === 1 && at(box(6, 9, 4, 2)) === 1 && at(box(6, 2, 20, 20)) === 1 && at(box(30, 9, 4, 4)) === 0, 'innen, halb, umschließend: je ein Fehler; daneben keiner')
}

console.log('Empfohlener Randabstand')
{
  const t = (y: number): Track => ({ layer: 'F.Cu', a: P(10, y), b: P(20, y), w: 0.2, net: 1 }), b = board(); b.rules = { ...b.rules!, edge: 0.2, edgeStd: 0.4 }
  const v = found({ ...b, tracks: [t(0.4), t(0.45), t(0.6)] }, /empfohlen/)
  ok(v.length === 1 && v[0].severity === 'warn' && /2 Leiterbahnstücke/.test(v[0].text) && Math.abs(v[0].value! - 0.3) < 1e-6, `Bahnen zwischen erlaubt und empfohlen: ein Hinweis (${v[0]?.text})`)
  ok(!found({ ...b, rules: { ...b.rules!, edgeStd: undefined }, tracks: [t(0.4)] }, /empfohlen/).length && withReserve(b, b.rules!).edgeStd === undefined, 'ohne Empfehlung keiner')
  const tab = (via: number, edge: number) => Array.from({ length: 12 }, (_, i) => Array.from({ length: i + 1 }, () => i < 5 ? 4 : i < 7 ? via : i === 11 ? edge : 10))
  const rule = (via: number, e1: number, e2: number) => readProRules([{ type: 'RULE', id: '["RULE","SAFE","s"]', d: { ruleState: 'DEFAULT', ruleContext: { safeSpacing: [{ layerId: 1, content: tab(via, e1) }, { layerId: 2, content: tab(via, e2) }] } } }] as unknown as Parameters<typeof readProRules>[0]).design(b, 0.254)
  ok(rule(20, 12, 12)?.clearanceStd === 0.508 && rule(200, 12, 12)?.clearanceStd === 1, 'Abstand an Vias ab 0,4 mm aus EasyEDA gilt beim Verlegen (höchstens 1 mm)')
  ok(Math.abs((rule(8, 12, 20)?.edgeStd ?? 0) - 0.508) < 1e-6, 'Randabstand: der größte Wert über alle Lagen')
}

console.log('Pad ohne Netz als Brücke')
{
  const b = board(), at = (w: number, net = 2) => { b.footprints = [part('U1', [pad('1', 10, 10, 1), pad('2', 13, 10, net), pad('', 11.5, 10, 0, w, 0.6)])]; return runDrc(b).violations.filter(v => v.kind === 'short').length }
  ok(at(2.4) === 1 && at(1) === 0 && at(2.4, 1) === 0, 'berührt es zwei Netze, ist das ein Kurzschluss; mit einem Netz oder Abstand nicht')
}

console.log('Steckkäfig')
{
  const cage = part('J1', Array.from({ length: 10 }, (_, i) => pad('C' + i, 10 + (i % 2) * 14, 5 + Math.floor(i / 2) * 5, 1, 1.5, 1.5, { type: 'thru', shape: 'circle', drill: { d: 1 }, layers: ['F.Cu', 'B.Cu'] })), { lib: 'SFP_Cage' })
  const plug = (dx: number) => part('J2', Array.from({ length: 20 }, (_, i) => pad('P' + i, 13 + dx + (i % 10) * 0.8, 10 + Math.floor(i / 10) * 6, 0, 0.5, 1.5)), { lib: 'SFP_Connector' })
  const hit = (dx: number) => { const b = board(); b.footprints = [cage, plug(dx)]; return runDrc(b).violations.filter(v => v.kind === 'overlap').length }
  ok(hit(0) === 0 && hit(6) === 1, 'Stecker im Käfig gehört so, halb daneben ist es eine Kollision')
}

console.log(failed ? `\n${failed} FEHLER` : '\nalle Prüfungen bestanden')
process.exit(failed ? 1 : 0)
