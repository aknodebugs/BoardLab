// 3D-Ansicht: Kamera, Schilder, Messen, Lagen, Bestücken, Sperrbereiche, Bohrungen, Zeichnung, Modellfarben – und die Ansicht selbst
// mit einer Attrappe der Grafikkarte (tests/fixtures/webgl.ts).  npx tsx tests/view3d.ts
import { fakePage } from './fixtures/webgl'
const page = fakePage(1000, 700)
import * as THREE from 'three'
import type { Board, Cutout, Footprint, Pad, SolidBody, Vec2 } from '../src/core/model'
import { padOutline, rotate } from '../src/core/geom'
import { classify } from '../src/core/packages'
import { stackupOf } from '../src/core/stackup'
import { corners, fitCamera, project, type V3 } from '../src/renderer/src/three/fit'
import { columnTags, layoutTags, type Placed, type TagBox } from '../src/renderer/src/three/tags'
import { measure, measureText, Snapper, stillThere, type SnapPoint } from '../src/renderer/src/three/measure'
import { explode, faceGeometry, stackItems, wallGeometry } from '../src/renderer/src/three/layers'
import { populationSteps, stepTitle } from '../src/renderer/src/three/populate'
import { bansOf, banText, keepoutKinds, sidesOf } from '../src/renderer/src/three/keepout'
import { boardWalls, drillRing, drills, TENT_MAX } from '../src/renderer/src/three/holes'
import { copperArt, maskArt, silkArt } from '../src/renderer/src/three/art'
import { colorClass, stepLooks, TIN, toSrgb, type RGB, type StepMeshData } from '../src/renderer/src/three/stepLook'
import { basePpm, FINISH, MASKS } from '../src/renderer/src/three/paint'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const near = (a: number, b: number, t = 1e-6) => Math.abs(a - b) <= t
const near2 = (a: Vec2, b: Vec2, t = 1e-6) => near(a.x, b.x, t) && near(a.y, b.y, t)
const part = (name: string) => console.log('\n' + name)

// ---------- selbst gebaute Platine ----------
type PadIn = Partial<Pad> & { local: Vec2; size: Vec2 }
const pad = (num: string, x: number, y: number, w: number, h: number, o: Partial<Pad> = {}): PadIn => ({ num, local: { x, y }, size: { x: w, y: h }, ...o })
function fp(ref: string, lib: string, at: Vec2, rot: number, side: 'top' | 'bottom', pads: PadIn[], o: Partial<Footprint> = {}): Footprint {
  const S = side === 'top' ? 'F' : 'B'
  return {
    ref, value: '', lib, at, rot, side, graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: pads.some(p => p.type === 'thru'),
    pads: pads.map(p => { const l = side === 'top' ? p.local : { x: p.local.x, y: -p.local.y }, d = rotate(l, rot); return { type: 'smd', shape: 'rect', rratio: 0, layers: p.type === 'thru' ? ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu', 'F.Mask', 'B.Mask'] : [S + '.Cu', S + '.Mask', S + '.Paste'], net: 1, ...p, num: p.num ?? '', rot, local: l, at: { x: at.x + d.x, y: at.y + d.y } } as Pad }), ...o
  }
}
const chip = (ref: string, lib: string, x: number, y: number, rot = 0, side: 'top' | 'bottom' = 'top', value = '100 nF') => fp(ref, lib, { x, y }, rot, side, [pad('1', -0.8, 0, 0.8, 0.95), pad('2', 0.8, 0, 0.8, 0.95, { net: 2 })], { value })
const C06 = 'Capacitor_SMD:C_0603_1608Metric', R06 = 'Resistor_SMD:R_0603_1608Metric'
const solid = (x0: number, y0: number, x1: number, y1: number, z0: number, z1: number, o: Partial<SolidBody> = {}): SolidBody => ({ pts: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }], z0, z1, ...o })
function board(o: Partial<Board> = {}): Board {
  return {
    name: 'Prüfplatine', source: 'boardlab', thickness: 1.6, copperLayers: ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu'], copperThickness: { 'F.Cu': 0.035, 'In1.Cu': 0.0152, 'In2.Cu': 0.0152, 'B.Cu': 0.035 },
    outline: [[{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 40 }, { x: 0, y: 40 }]], bbox: { minX: 0, minY: 0, maxX: 60, maxY: 40 }, graphics: [], texts: [], tracks: [], vias: [], zones: [], footprints: [], nets: ['', 'GND', 'VCC'], warnings: [], ...o
  }
}

part('Kamera einpassen')
{
  const views: [string, V3, V3][] = [['oben', [0, 1, 0], [0, 0, -1]], ['unten', [0, -1, 0], [0, 0, -1]], ['schräg', [-0.42, 0.62, 0.66], [0, 1, 0]], ['vorn', [0, 0.28, 0.95], [0, 1, 0]]]
  // Platine 60 × 40 und ein 25 mm hohes Teil, das 12 mm übersteht – genau das ragte früher aus dem Bild
  const pts = [...corners([-30, -1.6, -20], [30, 0, 20]), ...corners([25, 0, -8], [42, 25, 8])]
  let inside = true, tight = true, clear = true
  for (const [, dir, up] of views) for (const asp of [0.5, 1, 1.8, 3]) {
    const f = fitCamera(pts, dir, up, 35, asp), q = pts.map(p => project(p, f.eye, dir, up, 35, asp)), mx = Math.max(...q.map(p => Math.abs(p[0]))), my = Math.max(...q.map(p => Math.abs(p[1])))
    if (mx > 0.9001 || my > 0.9001) inside = false
    if (Math.max(mx, my) < 0.8999) tight = false
    const g = fitCamera(pts, dir, up, 35, asp, 0, { l: 0.1, r: 0.3, t: 0.2, b: 0 }), w = pts.map(p => project(p, g.eye, dir, up, 35, asp))
    if (w.some(p => p[0] < -0.8 - 1e-6 || p[0] > 0.4 + 1e-6 || p[1] > 0.6 + 1e-6 || p[1] < -1 - 1e-6)) clear = false
  }
  ok(inside, 'überstehende und hohe Teile bleiben im Bild (4 Ansichten, 4 Seitenverhältnisse)')
  ok(tight, 'und das Bild ist gefüllt: in einer Richtung bis an den Rand von 5 % je Seite')
  ok(clear, 'Streifen unter Bedienleisten bleiben frei')
  const f = fitCamera(pts, [0, 1, 0], [0, 0, -1], 35, 1.5)
  ok(near(f.target[1], 0, 1e-9) && near(f.target[0], f.eye[0], 1e-9), 'Blickziel liegt auf der Platine')
}

part('Schilder')
{
  const frame = { x0: 0, y0: 0, x1: 1000, y1: 700 }
  const over = (a: Placed, b: Placed) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
  // unabhängige Prüfung: beide Linien in kleinen Schritten abtasten statt mit derselben Formel
  const steps = (a: TagBox, p: Placed) => Array.from({ length: 61 }, (_, i) => ({ x: a.x + (p.lx - a.x) * i / 60, y: a.y + (p.ly - a.y) * i / 60 }))
  const bad = (tags: TagBox[], put: Placed[]) => {
    let n = 0
    for (let i = 0; i < put.length; i++) for (let j = 0; j < put.length; j++) if (i !== j) {
      if (j > i && over(put[i], put[j])) n++
      if (steps(tags[put[i].i], put[i]).some(q => q.x > put[j].x + 1 && q.x < put[j].x + put[j].w - 1 && q.y > put[j].y + 1 && q.y < put[j].y + put[j].h - 1)) n++
    }
    return n
  }
  const cross = (tags: TagBox[], put: Placed[]) => { let n = 0; const s = (a: Vec2, b: Vec2, c: Vec2) => Math.sign((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)); for (let i = 0; i < put.length; i++) for (let j = 0; j < i; j++) { const a = tags[put[i].i], b = { x: put[i].lx, y: put[i].ly }, c = tags[put[j].i], d = { x: put[j].lx, y: put[j].ly }; if (s(a, b, c) * s(a, b, d) < 0 && s(c, d, a) * s(c, d, b) < 0) n++ } return n }
  // Zufall mit festem Anfang: jeder Lauf prüft dasselbe
  let seed = 7
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  let errs = 0, shown = 0, total = 0, out = 0
  for (let k = 0; k < 20; k++) {
    const tags = Array.from({ length: 24 }, (): TagBox => ({ x: 120 + rnd() * 760, y: 100 + rnd() * 500, w: 50 + rnd() * 90, h: 23 })), put = layoutTags(tags, frame)
    errs += bad(tags, put) + cross(tags, put); shown += put.length; total += tags.length
    out += put.filter(p => p.x < 0 || p.y < 0 || p.x + p.w > 1000 || p.y + p.h > 700).length
  }
  ok(errs === 0, 'freie Schilder: keine Überdeckung, keine Linie durch ein fremdes Schild, keine Kreuzung (20 × 24 Schilder)')
  ok(out === 0 && shown > total * 0.95, `alle im Bild, ${shown} von ${total} gesetzt`)
  const heap = Array.from({ length: 40 }, (): TagBox => ({ x: 200, y: 200, w: 120, h: 23 })), few = layoutTags(heap, { x0: 100, y0: 150, x1: 320, y1: 260 })
  ok(few.length < 40 && few.length > 0 && bad(heap, few) === 0, `zu wenig Platz: überzählige entfallen statt sich zu überdecken (${few.length} von 40)`)
  const block = [{ x: 0, y: 0, w: 1000, h: 330 }], b1 = layoutTags([{ x: 500, y: 350, w: 80, h: 23 }], frame, undefined, block)
  ok(b1.length === 1 && b1[0].y >= 330, 'Bedienleisten bleiben frei')
  const t1 = [{ x: 500, y: 350, w: 80, h: 23 }], first = layoutTags(t1, frame)[0], d = { dx: first.x + 40 - 500, dy: first.y + 11.5 - 350 }, again = layoutTags([{ ...t1[0], x: 520, y: 340 }], frame, () => d)[0]
  ok(near(again.x - first.x, 20, 1e-9) && near(again.y - first.y, -10, 1e-9), 'beim Drehen bleibt ein Schild an seinem Anker, statt zu springen')
  ok(layoutTags([{ x: -300, y: 50, w: 80, h: 23 }], frame).length === 0, 'Anker außerhalb des Bildes: kein Schild')

  for (const [name, tags, fr, left] of [
    ['rechts neben dem Stapel', Array.from({ length: 9 }, (_, i): TagBox => ({ x: 600 + i * 0.4, y: 300 + i * 4, w: 180, h: 23 })), frame, false],
    ['dicht am rechten Rand', Array.from({ length: 9 }, (_, i): TagBox => ({ x: 760 + i * 25, y: 200 + i * 30, w: 200, h: 23 })), frame, false],
    ['links neben dem Stapel', Array.from({ length: 9 }, (_, i): TagBox => ({ x: 300 - i * 3, y: 660 + i, w: 150, h: 23 })), frame, true]
  ] as [string, TagBox[], typeof frame, boolean][]) {
    const put = columnTags(tags, fr, left)
    ok(put.length === 9 && bad(tags, put) === 0 && cross(tags, put) === 0 && put.every(p => p.x >= 0 && p.x + p.w <= 1000 && p.y >= 0 && p.y + p.h <= 700), `Lagen-Spalte ${name}: alle neun, ohne Überdeckung und Kreuzung`)
  }
}

part('Messen')
{
  const u1 = fp('U1', 'X:Teil', { x: 20, y: 10 }, 90, 'top', [pad('1', 3, 0, 1, 2), pad('2', -3, 0, 1, 2)]), b = board({
    footprints: [u1, fp('J1', 'X:Buchse', { x: 40, y: 30 }, 0, 'top', [pad('1', 0, 0, 2, 2, { type: 'thru', shape: 'circle', drill: { d: 1 } }), pad('', 5, 0, 3.2, 3.2, { type: 'np_thru', shape: 'circle', drill: { d: 3.2 }, layers: ['F.Mask', 'B.Mask'] })])],
    vias: [{ at: { x: 10, y: 30 }, d: 0.6, drill: 0.3, net: 1 }]
  }), s = new Snapper(b)
  ok(near2(u1.pads[0].at, { x: 20, y: 7 }), 'Lage des gedrehten Pads (Vergleichswert von Hand)')
  const p1 = s.snap({ x: 20.3, y: 7.2 }, 'top', 0.5)
  ok(p1.kind === 'pad' && near2(p1.pt, { x: 20, y: 7 }) && p1.text === 'Pad U1.1', 'Klick ins Pad fängt die Mitte: ' + p1.text)
  ok(s.snap({ x: 20.3, y: 7.2 }, 'bottom', 0.5).kind === 'free', 'SMD-Pad der Oberseite wird von unten nicht gefangen')
  const h = s.snap({ x: 40.2, y: 30.1 }, 'bottom', 0.5)
  ok(near2(h.pt, { x: 40, y: 30 }) && h.text === 'Bohrung 1,00 mm', 'Bohrung von beiden Seiten: ' + h.text)
  ok(s.snap({ x: 46, y: 30.9 }, 'top', 0.5).text === 'Loch 3,20 mm' && s.snap({ x: 10.1, y: 30 }, 'top', 0.5).text === 'Via 0,30 mm', 'Loch ohne Metall und Via')
  const c = s.snap({ x: 59.8, y: 0.2 }, 'top', 0.5), e = s.snap({ x: 25, y: 0.2 }, 'top', 0.5)
  ok(c.kind === 'corner' && near2(c.pt, { x: 60, y: 0 }) && e.kind === 'edge' && near2(e.pt, { x: 25, y: 0 }), 'Ecke und Kante')
  ok(s.snap({ x: 30, y: 20 }, 'top', 0.5).kind === 'free', 'sonst der freie Punkt')
  // runder Umriss: viele kleine Knicke sind keine Ecken
  const ring = Array.from({ length: 72 }, (_, i) => ({ x: 30 + 20 * Math.cos(i * Math.PI / 36), y: 20 + 20 * Math.sin(i * Math.PI / 36) }))
  ok(new Snapper(board({ outline: [ring] })).snap({ x: 49.9, y: 20 }, 'top', 0.5).kind === 'edge', 'runde Platine: kein Fang auf erfundene Ecken')
  // Befestigungsloch als runder Ausschnitt im Umriss: Klick irgendwo hinein fängt die Mitte; ein eckiger Ausschnitt ist kein Loch
  const frame = [{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 40 }, { x: 0, y: 40 }], cut = (n: number, r: number) => Array.from({ length: n }, (_, i) => ({ x: 12 + r * Math.cos(i * 2 * Math.PI / n), y: 9 + r * Math.sin(i * 2 * Math.PI / n) }))
  const o = new Snapper(board({ outline: [frame, cut(48, 3)] })).snap({ x: 13.5, y: 8 }, 'top', 0.3)
  ok(o.kind === 'hole' && near2(o.pt, { x: 12, y: 9 }) && o.text === 'Öffnung 6,00 mm', 'runder Ausschnitt zählt als Loch: ' + o.text)
  ok(new Snapper(board({ outline: [frame, cut(4, 3)] })).snap({ x: 12.2, y: 9 }, 'top', 0.3).kind === 'free' && new Snapper(board({ outline: [cut(48, 9)] })).snap({ x: 12.2, y: 9 }, 'top', 0.3).kind === 'free', 'eckiger Ausschnitt und runde Platine selbst sind kein Loch')
  const m = measure(p1, s.snap({ x: 40, y: 30 }, 'top', 0.5))
  ok(near(m.dx, 20) && near(m.dy, -23) && near(m.dist, Math.hypot(20, 23)), 'Abstand 30,48 mm, dx 20, dy −23 (nach oben positiv)')
  ok(measureText(m) === 'Pad U1.1 → Bohrung 1,00 mm: 30,48 mm, dx 20,00 mm, dy 23,00 mm', measureText(m))
  const on = (side: 'top' | 'bottom', hh: number): SnapPoint => ({ pt: { x: 1, y: 1 }, kind: 'part', text: 'C1', side, h: hh, hSrc: 'geschätzt aus der Bauform' })
  ok(near(measure(p1, on('top', 1.2)).dh!, 1.2) && measureText(measure(p1, on('top', 1.2))).includes('(Höhe 1,20 mm, geschätzt aus der Bauform)'), 'Bauhöhe mit Herkunft und Höhenunterschied')
  ok(measure(on('top', 1.2), on('bottom', 3)).dh === undefined, 'Teile auf verschiedenen Seiten: kein Höhenunterschied (wäre eine falsche Zahl)')
  const moved = new Snapper(board({ footprints: [fp('U1', 'X:Teil', { x: 21, y: 10 }, 90, 'top', [pad('1', 3, 0, 1, 2)])] }))
  ok(stillThere(s, p1) && !stillThere(moved, p1) && !stillThere(s, on('top', 1)), 'nach dem Verschieben eines Bauteils gilt sein altes Maß nicht mehr')
}

part('Lagen und Auszug')
{
  const b = board(), it = stackItems(b), st = stackupOf(b)
  ok(it.length === 9 && it.map(i => i.kind).join() === 'mask,copper,prepreg,copper,core,copper,prepreg,copper,mask', '4 Lagen: Lack, Kupfer, Prepreg, Kupfer, Kern, Kupfer, Prepreg, Kupfer, Lack')
  let z = 0, chain = true
  for (const i of it) { if (!near(i.z, z, 1e-9)) chain = false; z += i.h }
  ok(chain && near(z, 1.6, 1e-9), 'Schichten schließen lückenlos an und ergeben 1,60 mm')
  ok(it[1].name === 'Kupfer oben · 35 µm' && it[3].name === 'Kupfer innen 1 · 15 µm', it[1].name + ' / ' + it[3].name)
  ok(it.filter(i => i.kind === 'core' || i.kind === 'prepreg').every(i => !!i.assumed === !!st.assumed), 'angenommene Dicken sind als solche markiert')
  const two = stackItems(board({ copperLayers: ['F.Cu', 'B.Cu'] })), one = stackItems(board({ copperLayers: ['F.Cu'] }))
  ok(two.length === 5 && one.length === 4 && one[2].kind === 'core' && near(one[1].h + one[2].h, 1.6, 1e-9), 'zwei Lagen und eine Lage')
  const e0 = explode(it, 60, 0), e = explode(it, 60, 1)
  ok(e0.y.every((y, i) => near(y, -it[i].z, 1e-12)) && e0.lift[0] === 0, 'Auszug 0: jede Schicht liegt, wo sie hingehört')
  const gap = e.y.slice(1).map((y, i) => e.y[i] - it[i].h - y)
  ok(gap.every(g => near(g, gap[0], 1e-9)) && gap[0] > 3, `Auszug 1: gleiche Lücke von ${gap[0].toFixed(1)} mm zwischen allen Schichten`)
  ok(e.lift[0] > e.y[0] && -1.6 - e.lift[1] < e.y[8], 'Bauteile heben weiter ab als die oberste und unterste Schicht')
}

part('Bestückungsfolge')
{
  const b = board({ footprints: [
    fp('J1', 'Connector_PinHeader_2.54mm:PinHeader_1x04_P2.54mm_Vertical', { x: 5, y: 5 }, 0, 'top', [0, 1, 2, 3].map(i => pad(String(i + 1), 0, i * 2.54, 1.7, 1.7, { type: 'thru', shape: 'circle', drill: { d: 1 } }))),
    chip('C10', C06, 20, 10), chip('C2', C06, 25, 10), chip('C1', C06, 30, 10), chip('C3', C06, 30, 20, 0, 'bottom'), chip('C4', C06, 30, 25, 0, 'top', '1 µF'), { ...chip('C5', C06, 40, 10), dnp: true }, { ...chip('R1', R06, 40, 20), value: '10 k' }
  ] }), st = populationSteps(b)
  ok(st.map(s => s.refs.join('+')).slice(-2).join() === 'C3,J1', 'erst oben, dann unten, bedrahtete Teile zuletzt')
  ok(st.some(s => s.refs.join() === 'C1,C2,C10'), 'gleiche Teile zusammen und natürlich sortiert (C1, C2, C10)')
  ok(!st.some(s => s.refs.includes('C5')), 'nicht bestückte Teile kommen nicht vor')
  const top = st.filter(s => s.side === 'top' && !s.tht)
  ok(top.every((s, i) => !i || s.h >= top[i - 1].h) && top[0].refs[0] === 'R1', 'flache Teile vor hohen (Widerstand vor Kondensator)')
  ok(stepTitle(st.find(s => s.refs.includes('C1'))!) === '3 × 100 nF · C_0603_1608Metric', stepTitle(st.find(s => s.refs.includes('C1'))!))
}

part('Sperrbereiche')
{
  const poly = [{ x: 1, y: 1 }, { x: 5, y: 1 }, { x: 5, y: 5 }], cut = (o: Partial<Cutout>): Cutout => ({ layer: '*', poly, ...o })
  ok(banText(bansOf(cut({}))) === 'keine Kupferflächen', 'ohne Angabe: nur keine Kupferfläche')
  ok(banText(bansOf(cut({ keepout: true }))) === 'kein Kupfer (Leiterbahnen, Vias, Pads, Kupferflächen)', 'Sperrbereich: kein Kupfer, Bauteile erlaubt')
  ok(banText(['track', 'via']) === 'keine Leiterbahnen und Vias' && banText(['track', 'via', 'pad', 'pour', 'part']) === 'alles verboten', 'einzelne Verbote in Worten')
  const k = keepoutKinds(board({ pourCutouts: [cut({ layer: 'B.Cu', bans: ['part'] }), cut({ layer: 'F.Cu', bans: ['track', 'via'] }), cut({ layer: 'In1.Cu', bans: ['track', 'via'] }), cut({ bans: [] }), cut({ poly: poly.slice(0, 2) })] }))
  ok(k.length === 2 && k[0].count === 2 && k[0].where === 'oben, innen 1' && k[1].where === 'unten', 'nach Verbot zusammengefasst, Lagen in Worten: ' + k.map(x => x.text + ' / ' + x.where).join('; '))
  ok(k[0].color !== k[1].color, 'verschiedene Verbote, verschiedene Farben')
  ok(sidesOf(cut({ layer: 'F.Cu' })).bottom === false && sidesOf(cut({ layer: 'In1.Cu' })).top && sidesOf(cut({})).bottom, 'gezeigt auf der Seite, für die sie gelten')
}

part('Bohrungen')
{
  const at = (x: number): Vec2 => ({ x, y: 20 }), big = pad('1', 0, 0, 3, 3)
  const b = board({ footprints: [fp('U1', 'X:T', { x: 30, y: 20 }, 0, 'top', [big]), fp('J1', 'X:T', { x: 50, y: 20 }, 90, 'top', [pad('1', 0, 0, 3, 1.6, { type: 'thru', shape: 'oval', drill: { d: 2, w: 0.8 } })])], vias: [
    { at: at(5), d: 0.6, drill: 0.3, net: 1 }, { at: at(10), d: 0.6, drill: 0.3, net: 1, tentTop: false }, { at: at(30.5), d: 0.6, drill: 0.3, net: 1 }, { at: at(15), d: 1.2, drill: 0.8, net: 1 }, { at: at(20), d: 0.5, drill: 0.25, net: 1, span: ['F.Cu', 'In1.Cu'] }
  ] }), d = drills(b), v = (x: number) => d.find(q => q.via && near(q.c.x, x))!
  ok(v(5).tentTop && v(5).tentBottom && !v(5).top && !v(5).bottom, 'kleines abgedecktes Via erscheint geschlossen')
  ok(v(10).top && v(10).tentBottom, 'einseitig freigestelltes Via: oben offen, unten zu')
  ok(v(30.5).top && v(30.5).tentBottom, 'Via im Pad liegt mit dem Pad frei')
  ok(TENT_MAX === 0.5 && v(15).top && v(15).bottom, 'großes Via (0,8 mm) bleibt offen, der Lack spannt sich nicht darüber')
  ok(v(20).z0 === 0 && v(20).z1 > 0.05 && v(20).z1 < 0.6 && !v(20).bottom && !v(20).tentBottom, `Sackloch endet an der ersten Innenlage (${v(20).z1.toFixed(3)} mm) und ist unten nicht zu sehen`)
  const s = d.find(q => q.slot)!, xs = s.slot!.map(p => p.x), ys = s.slot!.map(p => p.y)
  ok(near(Math.max(...ys) - Math.min(...ys), 2, 0.01) && near(Math.max(...xs) - Math.min(...xs), 0.8, 0.01), 'Langloch dreht mit dem Bauteil (2,0 mm lang, 0,8 mm breit)')
  ok(drillRing(v(15), 24, 0.1).every(p => near(Math.hypot(p.x - 15, p.y - 20), 0.5, 1e-9)), 'Aufweitung des Lochrands')
  // Randkontakt: Loch (r = 0,5) mit der Mitte auf der Kante x = 0, eines im Innern, eines neben der Platine
  const rect: Vec2[] = [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 30 }, { x: 0, y: 30 }], pin = (x: number, y: number) => fp('J', 'X:T', { x, y }, 0, 'top', [pad('1', 0, 0, 1.6, 1.6, { type: 'thru', shape: 'circle', drill: { d: 1 } })])
  const len = (w: { ring: Vec2[]; open?: boolean }) => w.ring.reduce((s, p, i) => i || !w.open ? s + Math.hypot(p.x - w.ring.at(i - 1)!.x, p.y - w.ring.at(i - 1)!.y) : s, 0)
  for (const outline of [rect, [...rect].reverse()]) {
    const cb = { ...board({ footprints: [pin(0, 10), pin(20, 15), pin(-5, 20)] }), outline: [outline] }, hs = drills(cb), w = boardWalls(cb, hs, q => drillRing(q, 72)), at = (x: number) => w.of.get(hs.find(q => near(q.c.x, x))!)!
    ok(at(0).length === 1 && !!at(0)[0].open && at(0)[0].ring.every(p => p.x > -1e-6) && near(len(at(0)[0]), Math.PI / 2, 0.002), `Randkontakt: nur die halbe Hülse steht, nichts ragt über die Kante (Bogen ${len(at(0)[0]).toFixed(3)} mm)`)
    ok(at(20).length === 1 && !at(20)[0].open && at(-5).length === 0, 'Loch im Innern bleibt ganz, neben der Platine steht keine Hülse')
    ok(near(w.edge.reduce((s, e) => s + len(e), 0), 139, 0.002) && !w.edge.some(e => e.ring.some((p, i) => i && Math.abs(p.x) < 1e-6 && Math.abs(e.ring[i - 1].x) < 1e-6 && (p.y - 10) * (e.ring[i - 1].y - 10) < 0)), 'Platinenkante ist im halben Loch offen (139 statt 140 mm)')
    const g = wallGeometry(w.edge.map(e => ({ ...e, y0: 0, y1: -1.6 }))), P = g.attributes.position, N = g.attributes.normal, mid = Array.from({ length: P.count / 4 }, (_, k) => k * 4).filter(k => Math.hypot(N.getX(k), N.getZ(k)) > 0.5)
    ok(mid.length === P.count / 4 && mid.every(k => { const x = (P.getX(k) + P.getX(k + 1)) / 2 + N.getX(k) * 0.1, z = (P.getZ(k) + P.getZ(k + 1)) / 2 + N.getZ(k) * 0.1; return x < 0 || x > 40 || z < 0 || z > 30 }), 'Kantenstücke zeigen nach außen')
  }
  // Der Umriss folgt dem halben Loch schon: Die Hülse bleibt trotzdem
  const notch = [...rect.slice(0, 3), { x: 0, y: 30 }, ...Array.from({ length: 49 }, (_, i) => { const a = Math.PI / 2 - Math.PI * i / 48; return { x: 0.5 * Math.cos(a), y: 10 + 0.5 * Math.sin(a) } })], nb = { ...board({ footprints: [pin(0, 10)] }), outline: [notch] }, nh = drills(nb), nw = boardWalls(nb, nh, q => drillRing({ ...q, r: q.r * 0.985 }, 72)).of.get(nh[0])!
  ok(nw.length === 1 && Math.abs(len(nw[0]) - Math.PI / 2 * 0.985) < 0.1 && nw[0].ring.every(p => p.x > -0.06), `Umriss mit fertiger Kerbe: halbe Hülse bleibt (${len(nw[0]).toFixed(2)} mm)`)
  ok(boardWalls({ outline: [] }, nh, q => drillRing(q, 8)).of.get(nh[0])!.length === 1, 'ohne Umriss bleiben alle Hülsen')
  ok(drills(b) === d, 'je Platine nur einmal gerechnet')
}

part('Zeichnung der Lagen, Flächen und Wände')
{
  const b = board({ maskExpansion: 0.1, footprints: [fp('U1', 'X:T', { x: 30, y: 20 }, 90, 'bottom', [pad('1', 5, 2, 1, 3)])], vias: [{ at: { x: 5, y: 5 }, d: 0.6, drill: 0.3, net: 1, span: ['F.Cu', 'In1.Cu'] }, { at: { x: 8, y: 5 }, d: 0.6, drill: 0.3, net: 1, tentTop: false }],
    tracks: [{ layer: 'F.Cu', a: { x: 1, y: 1 }, b: { x: 9, y: 1 }, w: 0.25, net: 1 }], zones: [{ layer: 'In1.Cu', net: 1, filled: true, polys: [[{ x: 0, y: 0 }, { x: 9, y: 0 }, { x: 9, y: 9 }]], holes: [[[{ x: 6, y: 2 }, { x: 7, y: 2 }, { x: 7, y: 3 }]]] }],
    graphics: [{ layer: 'F.SilkS', shape: { t: 'line', a: { x: 1, y: 1 }, b: { x: 2, y: 1 }, w: 0.15 } }, { layer: 'B.SilkS', shape: { t: 'circle', c: { x: 3, y: 3 }, r: 1, w: 0.1, fill: false } }] })
  const top = copperArt(b, 'F.Cu'), in1 = copperArt(b, 'In1.Cu'), bot = copperArt(b, 'B.Cu')
  ok(top.strokes.length === 1 && top.strokes[0].w === 0.25 && top.discs.length === 2, 'Kupfer oben: Bahn und beide Vias')
  ok(in1.zones.length === 1 && in1.zones[0].rings.length === 2 && in1.discs.length === 2, 'Innenlage: Fläche mit Aussparung')
  ok(bot.discs.length === 1 && bot.fills.length === 1, 'Kupfer unten: Sackloch endet vorher, Pad des unteren Bauteils ist da')
  // Unterseite von Hand: Bibliothek (5|2) → gespiegelt (5|−2) → um 90° gedreht: x' = y = −2, y' = −x = −5
  const bx = bot.fills[0].box, mk = maskArt(b, 'bottom').fills[0].box
  ok(near2({ x: (bx[0] + bx[2]) / 2, y: (bx[1] + bx[3]) / 2 }, { x: 28, y: 15 }, 1e-9) && near(bx[2] - bx[0], 3, 1e-9), 'Pad der Unterseite liegt bei x 28, y 15 und ist quer')
  ok(near(mk[2] - mk[0], 3.2, 1e-9) && maskArt(b, 'top').fills.length === 0 && maskArt(b, 'top').discs.length === 1, 'Lacköffnung 0,1 mm größer je Seite; freigestelltes Via nur oben')
  ok(silkArt(b, 'top').strokes.length === 1 && silkArt(b, 'bottom').strokes[0].closed === true, 'Bestückungsdruck je Seite')
  const hole = [{ x: 10, y: 10 }, { x: 20, y: 10 }, { x: 20, y: 20 }, { x: 10, y: 20 }], cut = board({ outline: [board().outline[0], hole] }), g = faceGeometry(cut), P = g.attributes.position, I = g.index!
  let area = 0
  for (let i = 0; i < I.count; i += 3) { const [a, c, e] = [0, 1, 2].map(k => I.getX(i + k)); area += Math.abs((P.getX(c) - P.getX(a)) * (P.getY(e) - P.getY(a)) - (P.getX(e) - P.getX(a)) * (P.getY(c) - P.getY(a))) / 2 }
  ok(near(area, 60 * 40 - 100, 1e-3), 'Platinenfläche mit Ausschnitt: 2300 mm²')
  // Wände: Normalen zeigen aus dem Material, egal wie herum der Umriss läuft
  let out = true
  for (const ring of [board().outline[0], [...board().outline[0]].reverse()]) { const w = wallGeometry([{ ring, y0: 0, y1: -1.6 }]), p = w.attributes.position, n = w.attributes.normal; for (let i = 0; i < p.count; i++) if ((p.getX(i) - 30) * n.getX(i) + (p.getZ(i) - 20) * n.getZ(i) <= 0) out = false }
  ok(out, 'Platinenkante: Normalen zeigen nach außen, unabhängig vom Umlaufsinn')
  ok(Object.keys(MASKS).length === 7 && new Set(Object.values(MASKS).map(m => m.base)).size === 7 && MASKS.white.silk !== MASKS.green.silk && FINISH.enig !== FINISH.hasl, 'sieben Lackfarben, auf Weiß dunkler Druck, zwei Oberflächen')
  ok(basePpm(board(), 4096) === 64 && near(basePpm(board({ bbox: { minX: 0, minY: 0, maxX: 400, maxY: 40 } }), 4096), 10.24), 'Auflösung der Oberfläche: höchstens 64 Bildpunkte je mm, große Platinen passen in die Textur')
}

part('Farben echter Modelle')
{
  const quad = (x0: number, x1: number, y0: number, y1: number, z: number, color: RGB, at = 0): StepMeshData => ({ position: new Float32Array([x0, y0, z, x1, y0, z, x1, y1, z, x0, y1, z]), index: new Uint32Array([0, 1, 2, 0, 2, 3].map(i => i + at)), color, groups: [] })
  const box = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, color: RGB): StepMeshData => {
    const p: number[] = []; for (let i = 0; i < 8; i++) p.push(i & 1 ? x1 : x0, i & 2 ? y1 : y0, i & 4 ? z1 : z0)
    return { position: new Float32Array(p), index: new Uint32Array([0, 2, 1, 1, 2, 3, 4, 5, 6, 5, 7, 6, 0, 1, 4, 1, 5, 4, 2, 6, 3, 3, 6, 7, 0, 4, 2, 2, 4, 6, 1, 3, 5, 3, 7, 5]), color, groups: [] }
  }
  ok(near(toSrgb(0.214), 0.5, 0.002) && toSrgb(0) === 0 && near(toSrgb(1), 1, 1e-9), 'lineare Lichtwerte → sRGB (0,214 → 0,50)')
  ok(colorClass([0.6, 0.6, 0.62]) === 'none' && colorClass([0.592, 0.639, 0.855]) === 'none' && colorClass([1, 1, 1]) === 'white' && colorClass([0.6, 0.6, 0.6]) === 'real', 'Vorgabe des Lesers und des CAD-Programms zählen nicht als Farbe')
  const red = stepLooks([quad(0, 1, 0, 1, 0, [0.5, 0.01, 0.01])])[0].looks[0]
  ok(near(red.rgb[0], 0.735, 0.002) && red.metal === 0, 'echte Farbe bleibt, richtig umgerechnet')
  const blue = stepLooks([quad(0, 1, 0, 1, 0, [0.58, 0.6, 0.64])])[0].looks[0]
  ok(blue.metal === 1 && Math.max(...blue.rgb) - Math.min(...blue.rgb) < 0.02, 'bläuliches CAD-Grau wird zu neutralem Blech')
  const W: RGB = [1, 1, 1], cap = classify(chip('C1', C06, 0, 0)), res = classify(chip('R1', R06, 0, 0))
  const mc = stepLooks([box(-0.45, 0.45, -0.4, 0.4, 0, 0.8, W), box(-0.8, -0.45, -0.4, 0.4, 0, 0.8, W), box(0.45, 0.8, -0.4, 0.4, 0, 0.8, W)], cap)
  ok(cap.kind === 'chipC' && mc[0].looks[0].rgb[0] > mc[0].looks[0].rgb[2] + 0.1 && mc[0].looks[0].metal === 0 && mc[1].looks[0] === TIN && mc[2].looks[0] === TIN, 'weißes Kondensator-Modell: brauner Körper, verzinnte Kappen')
  // ein einziges Netz: fünf Quader hintereinander (Kappe, Körper …) aus Teilflächen
  const parts = [box(-0.8, -0.6, -0.4, 0.4, 0, 0.45, W), box(-0.6, 0.6, -0.4, 0.4, 0, 0.45, W), box(0.6, 0.8, -0.4, 0.4, 0, 0.45, W)], one: StepMeshData = { position: new Float32Array(parts.flatMap(p => [...p.position])), index: new Uint32Array(parts.flatMap((p, i) => [...p.index].map(k => k + i * 8))), color: W, groups: [] }
  const mr = stepLooks([one], res)[0], dark = mr.groups.find(g => Math.max(...mr.looks[g.look].rgb) < 0.2)!
  ok(mr.groups.length === 3 && mr.groups.reduce((s, g) => s + g.count, 0) === one.index.length && dark.count === 6, 'Widerstand aus einem Netz: Keramik, dunkle Oberseite, Kappen – kein Dreieck geht verloren')
  const top = [...mr.index!.slice(dark.start, dark.start + 6)].every(i => near(one.position[i * 3 + 2], 0.45, 1e-6))
  ok(top, 'dunkel ist die Oberseite')
  // liegendes Modell: „oben" ist hier −y
  const lay: StepMeshData = { ...one, position: new Float32Array(one.position.length) }
  for (let i = 0; i < one.position.length; i += 3) { lay.position[i] = one.position[i]; lay.position[i + 1] = -one.position[i + 2]; lay.position[i + 2] = one.position[i + 1] }
  const ml = stepLooks([lay], res, [0, -1, 0])[0], dl = ml.groups.find(g => Math.max(...ml.looks[g.look].rgb) < 0.2)!
  ok([...ml.index!.slice(dl.start, dl.start + dl.count)].every(i => near(lay.position[i * 3 + 1], -0.45, 1e-6)), 'liegendes Modell: Oberseite nach der Lage auf der Platine')
}

// ---------- die Ansicht selbst ----------
const { Viewer } = await import('../src/renderer/src/three/viewer')
/* eslint-disable @typescript-eslint/no-explicit-any */
const style = { mask: 'green', finish: 'enig' } as const
const full = (name = 'Prüfplatine'): Board => board({
  name,
  footprints: [
    chip('C1', C06, 10, 10), chip('C2', C06, 15, 10, 90), chip('R1', R06, 20, 10), chip('C3', C06, 30, 20, 0, 'bottom'), chip('C1', C06, 45, 10),
    fp('J1', 'Connector_PinHeader_2.54mm:PinHeader_1x04_P2.54mm_Vertical', { x: 5, y: 20 }, 0, 'top', [0, 1, 2, 3].map(i => pad(String(i + 1), 0, i * 2.54, 1.7, 1.7, { type: 'thru', shape: 'circle', drill: { d: 1 } })))
  ],
  vias: [{ at: { x: 40, y: 30 }, d: 0.6, drill: 0.3, net: 1 }, { at: { x: 42, y: 30 }, d: 0.5, drill: 0.25, net: 1, span: ['F.Cu', 'In1.Cu'] }],
  tracks: [{ layer: 'F.Cu', a: { x: 10.8, y: 10 }, b: { x: 40, y: 30 }, w: 0.3, net: 1 }, { layer: 'In1.Cu', a: { x: 1, y: 1 }, b: { x: 40, y: 1 }, w: 0.3, net: 2 }],
  pourCutouts: [{ layer: 'F.Cu', poly: [{ x: 50, y: 30 }, { x: 58, y: 30 }, { x: 58, y: 38 }, { x: 50, y: 38 }], bans: ['track', 'part'] }]
})
const v: any = new Viewer(page.host), mem = () => ({ ...v.renderer.info.memory }) as { geometries: number; textures: number }
const same = (a: { geometries: number; textures: number }, b: typeof a) => a.geometries === b.geometries && a.textures === b.textures
const pics = (n = 3) => { for (let i = 0; i < n; i++) { v.dirty = true; page.frame() } }
const show = (m: { geometries: number; textures: number }) => `${m.geometries} Geometrien, ${m.textures} Texturen`
const box = (x: number, y: number, z: number, h: number): { position: Float32Array; index: Uint32Array } => { const g = new THREE.BoxGeometry(x, y, h).translate(0, 0, z + h / 2); return { position: new Float32Array(g.attributes.position.array), index: new Uint32Array(g.index!.array) } }

part('Ansicht: Lage und Kamera')
{
  const b = full()
  v.setBoard(b, style); pics()
  ok(v.parts.length === 6 && v.renderer.info.render.calls > 0 && mem().textures > 4, `gezeichnet: ${v.parts.length} Bauteile, ${show(mem())}`)
  const at = (x: number, y: number) => { v.camera.updateMatrixWorld(); return v.screen(x, 0, y, 1000, 700) as Vec2 }
  ok(at(60, 0).x > at(0, 0).x && at(0, 40).y > at(0, 0).y, 'von oben: x nach rechts, y nach unten wie im Layout')
  v.view('bottom')
  ok(at(60, 0).x < at(0, 0).x && at(0, 40).y > at(0, 0).y && v.facing() === 'bottom', 'von unten: seitlich gespiegelt, oben bleibt oben (Schrift ist lesbar)')
  let inside = true
  for (const kind of ['top', 'bottom', 'iso', 'front']) { v.view(kind); v.camera.updateMatrixWorld(); for (const p of v.fitPoints()) { const q = new THREE.Vector3(...p).project(v.camera); if (Math.abs(q.x) > 1 || Math.abs(q.y) > 1) inside = false } }
  ok(inside, 'alle vier Ansichten zeigen Platine und Bauteile ganz')
  {
    // ein weit neben der Platine geparktes Teil darf sie nicht winzig machen
    const n = v.fitPoints().length, was = v.boxes[0]; v.boxes[0] = was.clone().translate(new THREE.Vector3(500, 0, 0)); ok(v.fitPoints().length === n - 8, 'geparktes Teil weit daneben zählt nicht für den Bildausschnitt'); v.boxes[0] = was
  }
  page.bars = [{ cls: 'viewbar', rect: { left: 0, top: 0, right: 1000, bottom: 120 } }, { inset: 'r', rect: { left: 760, top: 0, right: 1000, bottom: 700 } }]
  v.view('top')
  ok(at(0, 0).y > 120 && at(60, 0).x < 760, 'Platine liegt neben den Bedienleisten')
  page.bars = []; v.view('top')
  const eye = () => v.camera.position.toArray().map((x: number) => +x.toFixed(6)).join()
  v.place([0, 0, 0], [5, 30, 12]); const mine = eye()
  v.setBoard({ ...b, footprints: b.footprints.slice() }, style)
  ok(eye() === mine, 'dieselbe Platine geändert: eigener Blick bleibt')
  v.setBoard(full('Andere'), style)
  ok(eye() !== mine && v.facing() === 'top', 'andere Platine: Draufsicht')
}

part('Ansicht: Körper aus der Datei liegen auf den Pads')
{
  let worst = 0, high = true, n = 0
  for (const side of ['top', 'bottom'] as const) for (const rot of [0, 90, 200, 317]) for (const op of [1, 0.25]) {
    const f = fp('ZZ1', 'Eigen:Sonderteil', { x: 30, y: 20 }, rot, side, [pad('1', 6, 2, 3, 1)]), s = side === 'top' ? 1 : -1
    f.solids = [solid(4.5, s * 2 - 0.5, 7.5, s * 2 + 0.5, 0.5, 4, { color: '#808080', opacity: op })]
    v.setBoard(board({ footprints: [f] }), style)
    const bx = v.boxes[0] as THREE.Box3 | undefined, o = padOutline(f.pads[0])
    if (!bx) { worst = 99; continue }
    n++
    worst = Math.max(worst, Math.abs(bx.min.x - Math.min(...o.map(p => p.x))), Math.abs(bx.max.x - Math.max(...o.map(p => p.x))), Math.abs(bx.min.z - Math.min(...o.map(p => p.y))), Math.abs(bx.max.z - Math.max(...o.map(p => p.y))))
    const [lo, hi] = side === 'top' ? [0.5, 4] : [-1.6 - 4, -1.6 - 0.5]
    if (!near(bx.min.y, lo, 1e-4) || !near(bx.max.y, hi, 1e-4)) high = false
  }
  ok(n === 16 && worst < 1e-3, `beide Seiten, vier Winkel: Körper deckt das Pad auf ${worst.toExponential(1)} mm`)
  ok(high, 'Höhe zählt von der Seite, auf der das Teil sitzt')
}

part('Ansicht: Zusatzfunktionen')
{
  const b = full()
  v.setBoard(b, style); v.view('top'); pics()
  const px = (x: number, y: number) => { const p = v.screen(x, 0, y, 1000, 700); return { clientX: p.x + 2, clientY: p.y - 2, shiftKey: true } }
  let m: any = null
  v.setMeasure(true, (x: any) => { m = x }); v.click(px(10.8, 10)); v.click(px(40, 30))
  ok(m && m.a.text === 'Pad C1.2' && m.b.text === 'Via 0,30 mm' && near(m.dist, Math.hypot(29.2, 20), 1e-9), `zwei Klicks: ${m && measureText(m)}`)
  v.setBoard({ ...b, footprints: b.footprints.map((f, i) => i ? f : chip('C1', C06, 11, 10)) }, style)
  ok(m === null, 'Bauteil verschoben: das alte Maß verschwindet')
  v.click({ ...px(11, 10), shiftKey: false })
  ok(v.meas.a?.kind === 'part' && v.meas.a.ref === 'C1' && v.meas.a.h > 0.3 && v.meas.a.h < 1.5 && /geschätzt/.test(v.meas.a.hSrc), `Klick aufs Bauteil: Bauhöhe ${v.meas.a?.h.toFixed(2)} mm, ${v.meas.a?.hSrc}`)
  v.setMeasure(false)

  v.setBoard(b, style)
  v.setXray(true, { layers: ['In1.Cu'], vias: true }); pics()
  const sheets = () => v.layerStack.sheets.filter((s: any) => s.group.visible).map((s: any) => s.item.id).join()
  ok(sheets() === 'In1.Cu' && v.layerStack.vias.visible && v.boardGroup.children.every((c: any) => c === v.ground || !c.visible), 'Röntgenbild zeigt nur die gewählte Innenlage und die Vias')
  v.setXray(false, { layers: null }); v.setExplode(1); v.view('iso'); pics()
  ok(v.layerStack.sheets.every((s: any) => s.group.visible) && v.lift[0] > 5 && v.stacks.sides[0].position.y === v.lift[0] && v.stacks.sides[1].position.y === -v.lift[1], 'Auszug: alle Schichten, Bauteile heben oben und unten ab')
  ok(v.tagCount.total === 9 && v.tagCount.shown === 9, `jede Schicht beschriftet (${v.tagCount.shown} von ${v.tagCount.total})`)
  v.setExplode(0); pics()
  ok(v.lift[0] === 0 && v.tagCount.total === 0 && v.boardGroup.children.every((c: any) => c.visible), 'zurück auf 0: Platine wie zuvor')

  v.view('top'); v.setTags([{ ref: 'C1', text: '61 °C', tone: 'warn' }, { ref: 'C1', text: '40 °C' }, { ref: 'C3', text: '55 °C' }, { ref: 'gibtsnicht', text: '?' }]); pics()
  const written = v.over.getContext('2d').texts as string[]
  ok(v.tagCount.shown === 3 && written.includes('55 °C · unten'), 'Schilder: auch bei doppelten Bezeichnern, Hinweis „unten" für die abgewandte Seite, unbekannte entfallen')
  const [t0, t1] = v.tagBoxes
  ok(Math.abs(t0.x - t1.x) > 100, 'zwei gleichnamige Bauteile: jedes Schild an seinem Teil')
  // schmales Fenster mit breiter Karte links: Die Platine darf teilweise darunter liegen, Schilder nicht
  page.size(580, 500); page.bars = [{ inset: 'l', rect: { left: 0, top: 0, right: 330, bottom: 400 } }]; v.resize()
  v.setTags(['C1', 'C2', 'R1', 'C3', 'J1'].map(ref => ({ ref, text: ref + ' mit Wert' }))); pics()
  ok(v.tagCount.shown >= 2 && v.tagBoxes.every((t: any) => t.x >= 330 && t.x + t.w <= 580), `schmales Fenster: ${v.tagCount.shown} Schilder, keines unter der Karte`)
  page.size(1000, 700); page.bars = []; v.resize()
  v.setTags([])

  const vis = () => { const s = new Set<number>(); for (const k of v.stacks.stacks) k.ids.forEach((id: number, i: number) => { if (k.mesh.visible && k.mesh.getVisibleAt(id)) s.add(k.part[i]) }); return [...s].sort((a, c) => a - c).join() }
  v.flush()
  ok(vis() === '0,1,2,3,4,5', 'alle Bauteile in den Stapeln')
  v.setPopulation([['R1'], ['C2'], ['C3']], 1)
  ok(vis() === '0,1,2,4,5' && !!v.popLines, 'Bestücken Schritt 2: R1 und C2 da, C3 noch nicht; Rahmen um den Schritt')
  v.setBoard({ ...b }, style); v.flush()
  ok(vis() === '0,1,2,4,5' && !!v.popLines, 'bleibt nach einer Änderung derselben Platine')
  v.setPopulation(null); v.setDim(0.3, ['J1']); pics(1)
  ok(vis() === '5' && v.stacks.flat.has('ghost'), 'Abblenden: nur die Ausnahme bleibt voll sichtbar')
  v.setDim(null)
  v.setKeepouts(true); pics(1)
  ok(v.keepGroup.visible && v.keepGroup.children.length > 0, 'Sperrbereiche eingeblendet')
  v.setKeepouts(false)
  const blob: Blob = await v.picture({ scale: 2, background: 'white', crop: false }), size = await blob.text()
  ok(size === '2000x1400', 'Bild in doppelter Größe: ' + size)
  ok(v.renderer.getPixelRatio() === 1 && v.renderer.domElement.width === 1000, 'danach wieder normale Auflösung')
  // Grafikkarte zurückgesetzt (Ruhezustand, neuer Treiber): Die Lichtumgebung lag nur im Grafikspeicher, ohne sie blieb das Bild fast schwarz
  const env = v.env, stack = (v.setXray(true), pics(1), v.layerStack)
  v.renderer.domElement.fire('webglcontextrestored'); pics(1)
  ok(v.env !== env && v.scene.environment === v.env.texture && !!v.layerStack && v.layerStack !== stack, 'nach dem Zurücksetzen der Grafikkarte: Licht und Lagen neu gemalt')
  v.setXray(false)
}

part('Ansicht: Wärmebild, Modelle, Gehäuse')
{
  const b = full(), res = (ox: number, dx: number) => ({ nx: 60, ny: 40, ox, oy: 0, dx }) as any, frame = new Float32Array(2400).fill(50)
  v.setBoard(b, style)
  v.setThermal(res(0, 1), frame, new Map([['C1', 90]]), 25, 100); pics(1)
  const uv = () => { const g = v.overlayGroup.children[0].geometry; let r = 0; for (let i = 0; i < g.attributes.uv.count; i++) if (near(g.attributes.position.getX(i), 60, 1e-4)) r = g.attributes.uv.getX(i); return r }
  ok(near(uv(), 1, 1e-6), 'Wärmebild: rechter Platinenrand = rechter Gitterrand')
  v.setThermal(res(-15, 1.5), frame, null, 25, 100)
  ok(near(uv(), (60 + 15) / (60 * 1.5), 1e-6), 'gleiche Zellenzahl, andere Lage des Gitters: Bild rückt mit')
  const heat = () => { let n = 0; for (const k of v.stacks.flat.get('heat')?.stacks ?? []) k.ids.forEach((id: number, i: number) => { if (k.mesh.visible && k.mesh.getVisibleAt(id) && k.part[i] === 2) n++ }); return n }
  const step: StepMeshData[] = [{ ...box(1.6, 0.8, 0, 0.45), color: [1, 1, 1], groups: [] }], place = (o: object) => ({ key: 'm', name: 'm', at: { x: 20, y: 10 }, rot: 0, rx: 0, ry: 0, rz: 0, dz: 0, side: 'top', ref: 'R1', ...o })
  v.setModels([place({})], new Map([['m', step]])); v.flush(); pics(1)
  ok(!!v.parts[2].alt && heat() > 0, 'Modell, das im Wärmebild nachgeladen wird, ist eingefärbt')
  v.setThermal(null, null, null)
  v.setModels([place({ ref: 'C1', at: { x: 45, y: 10 } })], new Map([['m', step]]))
  ok(!v.parts[0].alt && !!v.parts[4].alt, 'doppelter Bezeichner: Modell gehört zum Bauteil an seinem Platz')
  v.setModels([place({ ref: 'C1', at: { x: 27, y: 10 }, fp: 0 })], new Map([['m', step]]))
  ok(!!v.parts[0].alt && !v.parts[4].alt, 'Platznummer geht vor')
  v.flush()
  const a = v.boxes[0] as THREE.Box3
  ok(near(a.min.x, 27 - 0.8, 1e-4) && near(a.max.y, 0.45, 1e-4), 'Lage und Höhe des Modells')
  // Kennzeichnung: Teil 0 hat ein Modell, 1 ist Ersatzdarstellung, 2 lädt noch
  const sees = (kind: 'fest' | 'blass', part: number) => { let n = 0; for (const k of kind === 'blass' ? v.stacks.flat.get('ghost')?.stacks ?? [] : v.stacks.stacks) k.ids.forEach((id: number, i: number) => { if (k.mesh.visible && k.mesh.getVisibleAt(id) && k.part[i] === part) n++ }); return n > 0 }
  const lines = () => v.bareLines.reduce((n: number, l: any) => n + (l.visible ? l.geometry.attributes.position.count / 24 : 0), 0)
  const idx = (i: number) => v.parts[i].at as number
  const marks = new Map<number, 'load' | 'stand' | 'drawn'>([[idx(0), 'stand'], [idx(1), 'stand'], [idx(2), 'load']])
  v.setBare(marks); v.flush(); pics(1)
  ok(sees('fest', 0) && !sees('blass', 0), 'echtes Modell bleibt fest, auch wenn die Zählung nachhinkt')
  ok(sees('fest', 1) && !sees('blass', 1) && sees('blass', 2) && !sees('fest', 2) && lines() === 2, 'Ersatzkörper steht voll da und ist markiert, ladendes Teil scheint durch')
  v.setPartsVisible(false); v.flush(); ok(lines() === 0 && !sees('fest', 1) && !sees('blass', 2), 'Bauteile ausgeblendet: auch keine Umrisse')
  v.setBare(marks); v.flush(); ok(lines() === 0, 'neue Kennzeichnung bei ausgeblendeten Bauteilen bleibt unsichtbar'); v.setPartsVisible(true)
  v.setBare(marks, true); v.flush(); ok(sees('blass', 0) && sees('fest', 1), 'nur Ersatzdarstellungen hervorheben: echte treten zurück')
  v.setDim(0.25, []); ok(sees('blass', 0) && sees('blass', 1), 'eigenes Abblenden geht vor'); v.setDim(null)
  v.setBare(marks); v.setRealModels(false); v.flush(); ok(sees('fest', 1) && sees('fest', 2) && lines() === 0, 'echte Modelle abgeschaltet: keine Kennzeichnung einzelner Teile'); v.setRealModels(true)
  v.setThermal(res(0, 1), frame, new Map([['C1', 90]]), 25, 100); v.flush(); ok(!sees('blass', 1) && lines() === 0, 'Wärmebild bleibt ungestört'); v.setThermal(null, null, null)
  v.setBare(new Map()); v.flush(); ok(sees('fest', 1) && lines() === 0, 'ohne Angabe alles wie bisher')
  const step2: StepMeshData[] = [{ ...box(1.6, 0.8, 0, 2), color: [1, 1, 1], groups: [] }]
  v.setModels([place({ ref: 'C1', at: { x: 27, y: 10 }, fp: 0 })], new Map([['m', step2]])); v.flush()
  ok(near(v.boxes[0].max.y, 2, 1e-4), 'ausgetauschte Datei mit demselben Schlüssel: neue Form')

  let p: number[] | null = null
  v.onCasePick = (q: number[]) => { p = q }
  v.setCase([{ id: 'deckel', color: '#888888', withLid: true, mesh: box(40, 30, 18, 2) }], 'open', 12); v.scene.updateMatrixWorld(true)
  const c = new THREE.Box3().setFromObject(v.caseItems[0].mesh).getCenter(new THREE.Vector3())
  v.pickCase(new THREE.Raycaster(new THREE.Vector3(c.x + 3, 500, c.z), new THREE.Vector3(0, -1, 0)))
  ok(!!p && near(p![2], 20, 1e-3) && near(Math.abs(p![0]), 3, 1e-3), 'Klick auf den angehobenen Deckel liefert die Stelle am geschlossenen Gehäuse (Höhe 20 mm)')
  v.onCasePick = undefined; v.setCase(null)
}

part('Ansicht: Grafikspeicher')
{
  const b = full(), run = () => { v.setBoard(b, style); v.view('iso'); pics() }
  run(); run()
  const base = mem()
  for (let i = 0; i < 12; i++) run()
  ok(same(mem(), base), `zwölfmal dieselbe Platine: ${show(base)} → ${show(mem())}`)
  const frame = new Float32Array(2400).fill(50), step: StepMeshData[] = [{ ...box(1.6, 0.8, 0, 0.45), color: [1, 1, 1], groups: [] }]
  const use = () => {
    v.setModels([{ key: 'm', name: 'm', at: { x: 20, y: 10 }, rot: 0, rx: 0, ry: 0, rz: 0, dz: 0, side: 'top', ref: 'R1' }], new Map([['m', step]])); pics(1)
    v.setXray(true); pics(1); v.setExplode(0.7); pics(1); v.setXray(false); v.setExplode(0)
    v.setDim(0.3); v.setKeepouts(true); v.setPopulation([['R1'], ['C2']], 0); v.select('R1'); v.setTags([{ ref: 'C1', text: 'x' }]); pics(1)
    v.setThermal({ nx: 60, ny: 40, ox: 0, oy: 0, dx: 1 }, frame, new Map([['C1', 90]])); pics(1); v.updateDetail(); pics(1)
    v.setThermal(null, null, null); v.setDim(null); v.setPopulation(null); v.setTags([]); v.select(null); v.setKeepouts(false)
  }
  use(); run(); const after = mem()
  for (let i = 0; i < 4; i++) { use(); v.setBoard(full('Platine ' + i), style); run() }
  ok(same(mem(), after), `alle Funktionen benutzt und Platine gewechselt: ${show(after)} → ${show(mem())}`)
  v.setBoard(b, style); v.setBare(new Map([[v.parts[1].at as number, 'stand']])); v.flush()
  let freed = 0; for (const l of v.bareLines) l.geometry.addEventListener('dispose', () => freed++)
  const had = v.bareLines.length; v.dispose(); ok(had > 0 && freed === had && v.bareLines.length === 0, `Umrisse der Ersatzdarstellungen beim Schließen freigegeben (${freed} von ${had})`)
  // das eine Dreieck gehört three.js selbst (Weichzeichner der Schatten) und endet mit der Grafikschnittstelle
  ok(mem().geometries <= 1 && mem().textures === 0, `nach dem Schließen: ${show(mem())}`)
  ok(page.timers() === 0, 'kein Zeitgeber läuft weiter')
}

console.log(failed ? `\n${failed} Fehler` : '\n3D-Ansicht: alles in Ordnung')
process.exit(failed ? 1 : 0)
