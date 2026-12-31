// Bedienung des Layout-Editors ohne Fenster: Auswahlrahmen, Filter, Netznamen, Sperrflächen, Breite mit Herkunft, gemerkte Einstellungen:  npx tsx tests/layoutUi.ts
import { isDeepStrictEqual } from 'node:util'
import { emptyBoard } from '../src/core/schematic/toBoard'
import type { Board, Footprint, Pad } from '../src/core/model'
import { moveItems } from '../src/core/edit/edit'
import { rulesOf } from '../src/core/rules'
import { cornerAt, framePicks, isTouch } from '../src/renderer/src/layout/frame'
import { allowed, pickHit } from '../src/renderer/src/layout/pick'
import { DEFAULTS, hiddenOf, PANEL_MIN, readPrefs, withHidden, type PickPrefs } from '../src/renderer/src/layout/prefs'
import { banText, keepoutAt, keepoutText } from '../src/renderer/src/layout/keepout'
import { inkOn, MIN_FONT, placeNames, Taken, upright, type TrackSeg } from '../src/renderer/src/layout/names'
import { modeOf, widthInfo } from '../src/renderer/src/layout/width'
import { routeTools } from '../src/renderer/src/layout/routing'
import { BoardImage, holdOf, place } from '../src/renderer/src/layout/cache'
import { sameLayout } from '../src/renderer/src/layout/still'
import { runDrc } from '../src/core/drc'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }

const pad = (num: string, x: number, y: number, net: number, layers = ['F.Cu'], o: Partial<Pad> = {}): Pad => ({ num, type: 'smd', shape: 'rect', at: { x, y }, local: { x: 0, y: 0 }, size: { x: 1, y: 1 }, rot: 0, layers, net, ...o } as Pad)
const part = (ref: string, x: number, y: number, side: 'top' | 'bottom', pads: Pad[], o: Partial<Footprint> = {}): Footprint => ({ ref, value: '', lib: '', at: { x, y }, rot: 0, side, pads, graphics: [], localGraphics: [], texts: [], props: {}, ...o } as unknown as Footprint)
const base = emptyBoard('Rahmen', 60, 40)
const b: Board = { ...base, nets: ['', '/GND', '+5V', 'SIG'],
  footprints: [
    part('R1', 11, 10, 'top', [pad('1', 10, 10, 1), pad('2', 12, 10, 2)]),
    part('R2', 31, 10, 'bottom', [pad('1', 30, 10, 1, ['B.Cu']), pad('2', 32, 10, 2, ['B.Cu'])]),
    part('J1', 50, 10, 'top', [pad('1', 50, 10, 1, ['F.Cu', 'B.Cu'], { type: 'thru', drill: { d: 0.8 }, size: { x: 2, y: 2 } })])
  ],
  tracks: [
    { a: { x: 12, y: 10 }, b: { x: 20, y: 10 }, w: 0.5, layer: 'F.Cu', net: 2 },
    { a: { x: 20, y: 10 }, b: { x: 25, y: 15 }, w: 0.5, layer: 'F.Cu', net: 2 },
    { a: { x: 10, y: 20 }, b: { x: 40, y: 20 }, w: 1, layer: 'B.Cu', net: 1 },
    { a: { x: 30, y: 30 }, m: { x: 35, y: 25 }, b: { x: 40, y: 30 }, w: 0.4, layer: 'F.Cu', net: 3 }
  ],
  vias: [{ at: { x: 40, y: 20 }, d: 0.8, drill: 0.4, net: 1 }]
}
const both = new Set(['F.Cu', 'B.Cu']), top = new Set(['F.Cu']), all = DEFAULTS.pick
const f = (o: Partial<PickPrefs>): PickPrefs => ({ ...all, ...o })
const names = (l: { k: string; i: number }[]) => l.map(p => p.k + p.i).join(' ')

console.log('Auswahlrahmen')
ok(!isTouch(10, 50) && isTouch(50, 10), 'nach rechts = ganz im Rahmen, nach links = berührt')
const r = (x0: number, y0: number, x1: number, y1: number, touch: boolean, vis = both, p = all) => names(framePicks(b, { x: x0, y: y0 }, { x: x1, y: y1 }, touch, vis, 'F.Cu', p))
ok(r(9, 9, 21, 11, false) === 'fp0 track0', `nur ganz Eingeschlossenes: ${r(9, 9, 21, 11, false)}`)
ok(r(9, 9, 21, 11, true) === 'fp0 track0 track1', `berührt nimmt die angeschnittene Bahn dazu: ${r(9, 9, 21, 11, true)}`)
ok(r(9, 9.8, 20.1, 10.2, false) === '', 'halb eingeschlossen zählt nicht: Pads und Bahnbreite ragen hinaus')
ok(r(21, 19, 29, 21, false) === '' && r(21, 19, 29, 21, true) === 'track2', 'eine Bahn, die nur durch den Rahmen läuft, wird berührt, auch ohne Ende darin')
ok(r(21, 20.4, 29, 22, true) === 'track2' && r(21, 20.6, 29, 22, true) === '', 'die Breite der Bahn zählt mit (Rand bei 20,5 mm)')
ok(r(34, 24.9, 36, 25.1, true) === 'track3' && r(34, 29.5, 36, 30.5, true) === '', 'ein Bogen wird an seinem Scheitel getroffen, nicht auf der Sehne')
ok(r(40.2, 19.9, 41, 20.1, true, both, f({ track: false })) === 'via0', 'das Via wird an seinem Rand berührt')
ok(r(41, 21, 9, 9, false) === r(9, 9, 41, 21, false), 'die Ecken dürfen in jeder Reihenfolge kommen')

console.log('Auswahlfilter und ausgeblendete Lagen')
ok(r(0, 0, 60, 40, false, both, f({ track: false, via: false })) === 'fp0 fp1 fp2', 'nur Bauteile')
ok(r(0, 0, 60, 40, false, both, f({ activeOnly: true })) === 'fp0 fp2 track0 track1 track3 via0', `nur aktive Lage: Durchsteckbauteil und Via gehören dazu, unten Liegendes nicht (${r(0, 0, 60, 40, false, both, f({ activeOnly: true }))})`)
ok(!r(0, 0, 60, 40, false, top).includes('fp1') && !r(0, 0, 60, 40, false, top).includes('track2'), 'mit ausgeblendeter unterer Lage bleibt dort alles unberührt')
const hit = (x: number, y: number, vis = both, p = all, act = 'F.Cu') => { const k = pickHit(b, { x, y }, 0.1, vis, act, p); return k ? k.k + k.i : '' }
ok(hit(31, 10) === 'fp1' && hit(31, 10, top) === '' && hit(30, 10, top) === '', 'Bauteil auf der ausgeblendeten Lage: weder Körper noch Pad lassen sich anklicken')
ok(hit(50, 10, top) === 'fp2', 'Durchsteckbauteil bleibt wählbar, solange eine seiner Lagen sichtbar ist')
ok(hit(15, 10) === 'track0' && hit(15, 10, both, f({ track: false })) === '', 'gesperrte Leiterbahnen lassen sich nicht anklicken')
ok(hit(12, 10) === 'track0' && hit(12, 10, both, f({ track: false })) === 'fp0', 'ist die Bahn gesperrt, trifft der Klick das Pad darunter')
ok(hit(35, 25) === 'track3' && hit(35, 30) === '', 'ein Bogen wird auf seiner Linie getroffen, nicht auf der Sehne')
ok(hit(40, 20, both, f({ activeOnly: true })) === 'via0' && !allowed(b, { k: 'track', i: 2 }, both, 'F.Cu', f({ activeOnly: true })), 'nur aktive Lage gilt auch für den Klick')

console.log('Abschnitte und Ecken')
ok(JSON.stringify(cornerAt(b, 0, { x: 19.9, y: 10 }, 0.2)) === '[0,1]', 'an der Ecke werden beide Abschnitte gewählt')
ok(cornerAt(b, 0, { x: 16, y: 10 }, 0.2) === null && cornerAt(b, 1, { x: 25, y: 15 }, 0.2) === null, 'mitten auf der Bahn und am freien Ende nur einer')
const mv = moveItems(b, [{ k: 'track', i: 3 }], { x: 1, y: 0 }).tracks[3]
ok(!!mv.m && Math.abs(mv.m.x - 36) < 1e-9 && Math.abs(mv.a.x - 31) < 1e-9, 'ein verschobener Bogen bleibt ein Bogen')

console.log('Netznamen')
const measure = (t: string, s: number) => t.length * s * 0.55, W = 1000, H = 600
const seg = (y: number, w: number, text = 'GND', x0 = 100, x1 = 500): TrackSeg => ({ x0, y0: y, x1, y1: y, w, text })
const put = (segs: TrackSeg[], taken = new Taken()) => placeNames({ W, H, pads: [], segs, taken, measure })
ok(put([seg(100, 8)]).length === 0 && put([seg(100, 14)]).length === 1, 'erst wenn mindestens 11 px Schrift in die Bahn passen')
ok(put([seg(100, 20, 'SEHR_LANGER_NETZNAME', 100, 160)]).length === 0, 'der Name muss in die Länge passen')
ok(put([seg(100, 40)])[0].size >= MIN_FONT && put([seg(100, 14, 'GND', 0, 960)]).length === 3, 'auf langen Bahnen steht er mehrmals')
// viele Namen dicht an dicht: kein Rechteck darf ein anderes schneiden
const many: TrackSeg[] = []
for (let i = 0; i < 400; i++) { const a = (i * 37 % 360) * Math.PI / 180, x = (i * 131) % W, y = (i * 71) % H; many.push({ x0: x - 80 * Math.cos(a), y0: y - 80 * Math.sin(a), x1: x + 80 * Math.cos(a), y1: y + 80 * Math.sin(a), w: 14 + i % 9, text: 'NET' + i }) }
const lab = put(many)
const corners = (l: typeof lab[number]) => { const w = measure(l.text, l.size) / 2, h = l.size / 2, c = Math.cos(l.a), s = Math.sin(l.a); return [[-w, -h], [w, -h], [w, h], [-w, h]].map(([u, v]) => [l.x + u * c - v * s, l.y + u * s + v * c]) }
const cross = (p: number[][], q: number[][]) => ![p, q].some(o => o.some((_, i) => { const a = o[i], d = o[(i + 1) % 4], n = [d[1] - a[1], a[0] - d[0]], pr = (z: number[][]) => z.map(v => v[0] * n[0] + v[1] * n[1]), A = pr(p), B = pr(q); return Math.max(...A) <= Math.min(...B) || Math.max(...B) <= Math.min(...A) }))
let over = 0; lab.forEach((l, i) => lab.slice(0, i).forEach(m => { if (cross(corners(l), corners(m))) over++ }))
ok(lab.length > 40 && over === 0, `${lab.length} Namen gesetzt, ${over} übereinander`)
ok(lab.every(l => l.a > -Math.PI / 2 - 1e-6 && l.a < Math.PI / 2) && Math.abs(upright(Math.PI)) < 1e-9 && Math.abs(upright(Math.PI / 2) + Math.PI / 2) < 1e-9, 'nie auf dem Kopf, senkrecht von unten nach oben')
const pads = placeNames({ W, H, segs: [seg(100, 20, 'GND', 60, 140)], taken: new Taken(), measure, pads: [{ x: 100, y: 100, w: 60, h: 40, a: 0, text: 'GND', num: '1' }, { x: 300, y: 100, w: 20, h: 60, a: 0, text: 'SIG', num: '2' }, { x: 500, y: 100, w: 9, h: 60, a: 0, text: 'X' }] })
ok(pads.filter(l => l.kind === 'num').length === 1 && pads.find(l => l.text === 'SIG')!.a === -Math.PI / 2 && !pads.some(l => l.text === 'X'), 'großes Pad mit Nummer und Netz, schmales hochkant, zu kleines ohne')
ok(!pads.some(l => l.kind === 'track'), 'auf einem Pad steht kein Bahnname')
ok(inkOn('#2563eb') === '#ffffff' && inkOn('#f5a524') === '#0b1220' && inkOn('#c9a227') === '#0b1220', 'weiße Schrift auf dunklem Blau, dunkle auf Orange und Gold')

console.log('Sperrflächen')
const sq = (x: number, y: number, s: number) => [{ x, y }, { x: x + s, y }, { x: x + s, y: y + s }, { x, y: y + s }]
ok(banText({ layer: '*', poly: [] }) === 'keine Kupferflächen', 'ohne Angabe: nur Kupferflächen verboten')
ok(banText({ layer: '*', poly: [], bans: ['track', 'via', 'pad', 'pour'] }) === 'kein Kupfer' && banText({ layer: '*', poly: [], bans: ['via', 'part'] }) === 'keine Vias und Bauteile', 'Verbote in Worten')
ok(banText({ layer: '*', poly: [], bans: [] }) === 'ohne Verbot', 'ein Bereich ohne Verbot gibt sich nicht als Sperre aus')
const kb: Board = { ...b, pourCutouts: [{ layer: '*', poly: sq(0, 0, 20) }, { layer: 'B.Cu', poly: sq(5, 5, 4), bans: ['via'], part: 'U1' }] }
ok(keepoutText(keepoutAt(kb, { x: 6, y: 6 }, both)!) === 'Sperrfläche von U1 auf Unten: keine Vias', 'unter der Maus zählt die kleinste Fläche')
ok(keepoutAt(kb, { x: 6, y: 6 }, top)?.layer === '*' && keepoutAt(kb, { x: 30, y: 30 }, both) === null, 'ausgeblendete Lage zählt nicht, daneben ist nichts')

console.log('Breite und Verhalten')
const rules = rulesOf(b), bk: Board = { ...b, rules: { ...rules, classes: [{ name: 'Leistung', nets: ['GND'], trackStd: 1 }] } as Board['rules'] }
ok(widthInfo(b, rules, 2, 0.8).from === 'eigene' && widthInfo(b, rules, 2, 0).w === 0.5 && widthInfo(b, rules, 2, 0).from === 'wie Netz', 'eigene Vorgabe geht vor, sonst die Breite des Netzes')
ok(widthInfo(bk, rulesOf(bk), 1, 0).from === 'Netzklasse Leistung', `Breite der Netzklasse wird genannt (${widthInfo(bk, rulesOf(bk), 1, 0).from})`)
ok(widthInfo({ ...b, tracks: [], rules: undefined }, rules, 0, 0).from === 'Standard', 'ohne Bahn und Regel: Startwert, nicht als Regel ausgegeben')
ok(modeOf(true, true).id === 'both' && modeOf(false, false).label === 'Frei' && modeOf(false, true).label === 'Ausweichen', 'Verhalten beim Verlegen')

console.log('Zwischenspeicher des Via-Vorschlags')
const refs = { adoptRef: { current: null }, lastPath: { current: null }, lastPathGrid: { current: null }, altGrid: { current: [] }, viaPlanRef: { current: null } }
const rt = (o: { drill?: number; shove?: boolean; avoid?: boolean }) => routeTools({ ...refs, board: b, view: { current: { x: 0, y: 0, s: 20 } }, visible: both, snapG: p => p, diagFirst: false, shove: !!o.shove, avoid: !!o.avoid, route: null, rgrid: null, viaSize: { d: 0.8, drill: o.drill ?? 0.4 } })
const from = { net: 1, layer: 'F.Cu', from: { x: 10, y: 10 }, w: 0.3 }, to = { at: { x: 25, y: 20 }, net: 1, layer: 'B.Cu', kind: 'track' as const }
const p1 = rt({}).autoVia(from, to), p2 = rt({}).autoVia(from, to), p3 = rt({ drill: 0.3 }).autoVia(from, to)
ok(!!p1 && p1 === p2, 'gleiche Vorgaben: gemerkter Vorschlag')
ok(!!p3 && p3 !== p1 && p3.board.vias[p3.board.vias.length - 1].drill === 0.3, 'andere Bohrung: neuer Vorschlag mit der neuen Bohrung')
ok(rt({ drill: 0.3, avoid: true }).autoVia(from, to) !== p3 && rt({ drill: 0.3, shove: true }).autoVia(from, to) !== p3, 'anderes Verhalten beim Verlegen: neu gerechnet')

console.log('Gemerkte Einstellungen')
ok(isDeepStrictEqual(readPrefs(null), DEFAULTS) && isDeepStrictEqual(readPrefs('{kaputt'), DEFAULTS), 'ohne oder mit kaputtem Stand gilt der Standard')
const got = readPrefs('{"tab":"nets","w":10,"show":{"air":false,"pads":"ja"},"pick":{"whole":false}}')
ok(got.tab === 'nets' && got.w === PANEL_MIN && !got.show.air && got.show.pads === true && !got.pick.whole && got.pick.via, 'einzelne Werte zählen, Unsinn fällt auf den Standard zurück')
const h1 = JSON.stringify(withHidden(null, 'A', ['B.Cu']))
ok(hiddenOf(h1, 'A').join() === 'B.Cu' && hiddenOf(h1, 'B').length === 0, 'ausgeblendete Lagen gelten nur für dieselbe Platine')
ok(withHidden(h1, 'A', []).length === 0 && withHidden(JSON.stringify(Array.from({ length: 40 }, (_, i) => ['P' + i, ['B.Cu']])), 'A', ['F.SilkS']).length === 30, 'leer wird vergessen, höchstens 30 Platinen')

console.log('Fertiges Bild beim Schieben und Zoomen')
const shot = { v: { x: 50, y: 40, s: 10 }, W: 1500, H: 900 }
const q0 = place(shot, { x: 60, y: 40, s: 10 }, 1000, 600), q1 = place(shot, { x: 90, y: 40, s: 10 }, 1000, 600), q2 = place(shot, { x: 50, y: 40, s: 20 }, 1000, 600)
ok(q0.x0 === -350 && q0.covers && !q1.covers, '100 px geschoben deckt der Rand noch, 400 px nicht mehr')
ok(q2.k === 2 && q2.x0 === -1000 && q2.w === 3000, 'gezoomt wird um die Mitte')
ok(holdOf(1, false) < holdOf(1, true) && holdOf(10, true) < holdOf(1, true), 'ohne Gesamtbild und bei starker Vergrößerung wird früher scharf gezeichnet')

console.log('Nachgetragene 3D-Modelle')
const fp0 = b.footprints[0], with3d: Board = { ...b, footprints: [{ ...fp0, models: [], found: { path: 'x', src: 'kicad' }, body: { sig: 's', minX: 0, minY: 0, maxX: 9, maxY: 9, z0: 0, z1: 5 } } as unknown as Footprint, ...b.footprints.slice(1)] }
ok(sameLayout(b, with3d), 'Modell, Fund und Körper ändern am Layout nichts')
ok(JSON.stringify(runDrc(b).violations) === JSON.stringify(runDrc(with3d).violations), 'die Regelprüfung kommt mit und ohne 3D-Angaben zum selben Ergebnis')
ok(!sameLayout(b, { ...b, footprints: [{ ...fp0, at: { x: 12, y: 10 } }, ...b.footprints.slice(1)] }) && !sameLayout(b, { ...b, tracks: b.tracks.slice(1) }) && !sameLayout(b, { ...b, footprints: b.footprints.slice(1) }) && !sameLayout(b, { ...b, rules }), 'verschobenes Bauteil, fehlende Bahn, fehlendes Bauteil und neue Regeln zählen')

// Herauszoomen: Das alte Bild deckt die Fläche nicht mehr, also muss vorher gelöscht werden
{
  const log: string[] = [], ctx = { setTransform() {}, fillRect: (x: number, y: number, w: number, h: number) => log.push(`leer ${x} ${y} ${w} ${h}`), drawImage: () => log.push('bild') } as unknown as CanvasRenderingContext2D
  const g = globalThis as { document?: unknown }, had = g.document; g.document = { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) }
  const img = new BoardImage(), step = (s: number) => { log.length = 0; img.draw(ctx, ['x'], { x: 0, y: 0, s }, 800, 600, 1, { minX: 0, minY: 0, maxX: 10, maxY: 10 }, () => undefined, () => undefined, '#123'); return log.join() }
  step(10); const near = step(9), far = step(3); img.dispose(); g.document = had
  ok(near === 'bild' && far === 'leer 0 0 800 600,bild', `weit herausgezoomt wird erst gelöscht, dann gezeichnet (${far})`)
}

if (failed) { console.log(`\n${failed} Fehler`); process.exit(1) } else console.log('\nAlles in Ordnung')
