// Lücken der Geometrieprüfungen: Lötpads unter Lack, Umriss, Netzklassen, doppelte Vias, Randteile, Einlagen-Grenzen,
// Netzspannung hinter dem Gleichrichter, Masselage, Aufdruck, Importhinweise.   npx tsx tests/geometryGaps.ts
import { runDrc } from '../src/core/drc'
import { chainLoops, selfCross } from '../src/core/contour'
import { defaultRules, fabFor, rulesOf } from '../src/core/rules'
import { padOutline } from '../src/core/geom'
import { emptyBoard } from '../src/core/schematic/toBoard'
import { importBoard } from '../src/core/importBoard'
import { importNotes } from '../src/core/import/notes'
import { mainsChecks, mainsClosest, mainsLimits, mainsOf } from '../src/core/safety/mains'
import { analyzeEmc } from '../src/core/emc/analyze'
import { analyzeDecaps } from '../src/core/emc/decoupling'
import { guessGround, suggestPlanes } from '../src/core/edit/layers'
import { defaultFpSpec, genFootprint } from '../src/core/library/fpgen'
import { demoKicadPcb } from '../src/core/demo'
import { runDfm } from '../src/core/dfm'
import type { Board, Footprint, Pad, Vec2, Zone } from '../src/core/model'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const smd = (num: string, x: number, y: number, net: number, w = 1, h = 1, more: Partial<Pad> = {}): Pad => ({ num, type: 'smd', shape: 'rect', at: { x, y }, local: { x, y }, rot: 0, size: { x: w, y: h }, rratio: 0, layers: ['F.Cu', 'F.Mask', 'F.Paste'], net, ...more })
const thru = (num: string, x: number, y: number, net: number, d = 1, size = 2): Pad => smd(num, x, y, net, size, size, { type: 'thru', shape: 'circle', drill: { d }, layers: ['F.Cu', 'B.Cu', 'F.Mask', 'B.Mask'] })
const fp = (ref: string, pads: Pad[], more: Partial<Footprint> = {}): Footprint => ({ ref, value: '', lib: '', at: { ...pads[0].at }, rot: 0, side: 'top', pads, graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, ...more } as Footprint)
const box = (x0: number, y0: number, x1: number, y1: number): Vec2[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]
const base = (w = 40, h = 30, nets = ['', 'A', 'B', 'GND']): Board => { const b = emptyBoard('t', w, h); b.nets = nets; b.outline = [box(0, 0, w, h)]; b.bbox = { minX: 0, minY: 0, maxX: w, maxY: h }; return b }
const say = (b: Board, re: RegExp) => runDrc(b).violations.filter(v => re.test(v.text))

console.log('Lötpad ohne Öffnung im Lötstopp')
{
  const cu = ['F.Cu'], b = base()
  b.footprints = [fp('R1', [smd('1', 10, 10, 1), smd('2', 12, 10, 2, 1, 1, { layers: ['F.Cu', 'F.Paste'] })])]
  const v = say(b, /keine Öffnung im Lötstopp/)
  ok(v.length === 1 && v[0].severity === 'error' && v[0].kind === 'mask' && /Pad 2/.test(v[0].text), 'Pad 2 unter Lack ist ein Fehler')
  b.footprints = [fp('U1', [smd('1', 10, 10, 1), smd('2', 14, 10, 2), smd('2', 14, 10, 2, 4, 4, { layers: cu })])]
  ok(!say(b, /keine Öffnung im Lötstopp/).length, 'Kupfer zur Wärmeabfuhr unter einem offenen Pad derselben Nummer: keine Meldung')
  b.footprints = [fp('U1', [smd('1', 10, 10, 1), smd('2', 14, 10, 2, 1, 1, { layers: cu })], { graphics: [{ layer: 'F.Mask', shape: { t: 'poly', pts: box(13, 9, 15, 11), w: 0, fill: true } }] })]
  ok(!say(b, /keine Öffnung im Lötstopp/).length, 'gezeichnete Öffnung zählt')
  b.footprints = [fp('S1', [{ ...thru('1', 10, 10, 1, 0.3, 0.6), layers: ['F.Cu', 'B.Cu'] }]), fp('NT1', [smd('1', 20, 10, 1, 1, 1, { layers: cu }), smd('2', 21, 10, 2, 1, 1, { layers: cu })], { netTie: true })]
  ok(!say(b, /keine Öffnung im Lötstopp/).length, 'Nähvia und Netzbrücke: keine Meldung')
}

console.log('Umriss')
{
  const eight = [{ x: 0, y: 0 }, { x: 20, y: 20 }, { x: 20, y: 0 }, { x: 0, y: 20 }], c = selfCross(eight)
  ok(!!c && Math.abs(c.x - 10) < 1e-9 && Math.abs(c.y - 10) < 1e-9, 'liegende Acht: Kreuzung in der Mitte')
  const round = chainLoops([{ t: 'line', a: { x: 5, y: 0 }, b: { x: 35, y: 0 }, w: 0.1 }, { t: 'arc', a: { x: 35, y: 0 }, m: { x: 45, y: 10 }, b: { x: 35, y: 20 }, w: 0.1 }, { t: 'line', a: { x: 35, y: 20 }, b: { x: 5, y: 20 }, w: 0.1 }, { t: 'arc', a: { x: 5, y: 20 }, m: { x: -5, y: 10 }, b: { x: 5, y: 0 }, w: 0.1 }], 0.02)
  ok(round.length === 1 && !selfCross(round[0]) && !selfCross(box(0, 0, 9, 9)), 'Langloch-Umriss und Rechteck kreuzen sich nicht')
  const b = base(); b.outline = [eight]
  ok(say(b, /Platinenumriss kreuzt sich/).length === 1, 'Regelprüfung nennt die Kreuzung')
  const two = base(); two.outline.push(box(50, 0, 60, 10))
  ok(say(two, /zweiter Umriss/)[0]?.severity === 'error', 'zweiter Umriss neben der Platine ist ein Fehler')
  const cut = base(); cut.outline.push(box(10, 10, 15, 15))
  ok(!say(cut, /zweiter Umriss|kreuzt/).length, 'Ausschnitt in der Platine: keine Meldung')
  const kc = importBoard('zwei.kicad_pcb', new TextEncoder().encode(`(kicad_pcb (version 20221018) (generator t) (general (thickness 1.6)) (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (44 "Edge.Cuts" user)) (net 0 "")
    (gr_rect (start 0 0) (end 40 30) (stroke (width 0.1) (type default)) (fill none) (layer "Edge.Cuts")) (gr_rect (start 50 0) (end 60 10) (stroke (width 0.1) (type default)) (fill none) (layer "Edge.Cuts")))`))
  ok(say(kc, /einen weiteren Umriss neben/).length === 1, 'eingelesene Datei mit zwei Platinen: auch die Regelprüfung sagt es')
}

console.log('Teile genau auf der Kante')
{
  const at = (x: number, y: number) => { const b = base(); b.footprints = [fp('J1', [thru('1', x, y, 1)])]; const v = runDrc(b).violations; return [v.filter(q => q.kind === 'outside').length, v.filter(q => q.kind === 'edge').length].join() }
  const all = [at(0, 15), at(40, 15), at(20, 0), at(20, 30)]
  ok(new Set(all).size === 1 && all[0] === '0,1', 'links, rechts, oben, unten gleich: Kantenhinweis, nicht „neben der Platine" – ' + all.join(' '))
  ok(at(41, 15).startsWith('1'), '1 mm daneben zählt als neben der Platine')
}

console.log('Netzklassen und doppelte Vias')
{
  const b = base(), cls = (nets: string[]) => { b.rules = { ...defaultRules(b), classes: [{ name: 'Last', nets, trackWidth: 0.5 }] }; return say(b, /Netzklasse Last/) }
  ok(/wirkt auf kein Netz/.test(cls(['GND_ALT'])[0]?.text ?? ''), 'Klasse nur mit unbekanntem Netz wird genannt')
  ok(cls(['A', 'X9']).length === 1 && !/kein Netz\./.test(cls(['A', 'X9'])[0].text), 'nur das falsche Netz wird genannt')
  ok(!cls(['A', '/gnd', 'MOT*']).length, 'vorhandenes Netz und Muster mit *: keine Meldung')
  const v = base(), via = { at: { x: 10, y: 10 }, d: 0.6, drill: 0.3, net: 1 }
  v.vias = [via, { ...via }, { ...via, at: { x: 20, y: 10 } }]
  ok(say(v, /genau übereinander/).length === 1, 'zwei Vias an einer Stelle: eine Meldung')
}

console.log('Eigener Abstand am Pad: Raster rechnet wie der volle Vergleich')
{
  const b = base(60, 60); let s = 7; const rnd = () => (s = s * 16807 % 2147483647) / 2147483647
  for (let i = 0; i < 60; i++) b.footprints.push(fp('P' + i, [smd('1', 2 + rnd() * 56, 2 + rnd() * 56, 1 + i % 3, 0.4 + rnd() * 2, 0.4 + rnd() * 2, { clearance: 0.6 })]))
  // Leiterbahnen anderer Netze als waagerechte Striche: Abstand zum Rechteck lässt sich von Hand rechnen
  for (let i = 0; i < 40; i++) { const x = 2 + rnd() * 40, y = 2 + rnd() * 56; b.tracks.push({ a: { x, y }, b: { x: x + 14, y }, w: 0.2, layer: 'F.Cu', net: 4 }) }
  b.nets = ['', 'A', 'B', 'GND', 'T']
  b.rules = { ...defaultRules(b), clearance: 0.15 }
  const gap = (a0: number, a1: number, b0: number, b1: number) => Math.max(0, b0 - a1, a0 - b1)
  const want = new Map<string, number>()
  for (const f of b.footprints) { const p = f.pads[0], [q0, , q2] = padOutline(p); let d = Infinity
    for (const t of b.tracks) d = Math.min(d, Math.max(0, Math.hypot(gap(q0.x, q2.x, t.a.x, t.b.x), gap(q0.y, q2.y, t.a.y, t.a.y)) - 0.1))
    for (const g of b.footprints) if (g !== f && g.pads[0].net !== p.net) { const [r0, , r2] = padOutline(g.pads[0]); d = Math.min(d, Math.hypot(gap(q0.x, q2.x, r0.x, r2.x), gap(q0.y, q2.y, r0.y, r2.y))) }
    if (d < 0.598 && d >= 0.148) want.set(f.ref, d) }
  const got = new Map(say(b, /eigener Abstand/).map(v => [v.refs![0], v.value!]))
  ok(want.size > 5 && got.size === want.size && [...want].every(([k, d]) => Math.abs((got.get(k) ?? 9) - d) < 1e-6), `${want.size} von Hand gerechnete Stellen, ${got.size} gemeldet, gleiche Werte`)
  const z = base(); z.footprints = [fp('P', [smd('1', 10, 10, 1, 1, 1, { clearance: 0.8 })])]
  z.zones = [{ layer: 'F.Cu', net: 3, polys: [box(2, 2, 30, 20)], holes: [[box(9, 9, 11, 11)]], filled: true } as Zone]
  ok(Math.abs((say(z, /eigener Abstand/)[0]?.value ?? 9) - 0.5) < 1e-6, 'Aussparung 0,5 mm um das Pad: Abstand zum Rand der Fläche')
}

console.log('Pad in gespeicherter Füllung')
{
  const b = base(); b.footprints = [fp('J1', [smd('1', 10, 10, 1), smd('2', 14, 10, 2)])]
  b.pours = [{ layer: 'F.Cu', net: 3, outline: box(2, 2, 30, 20) } as NonNullable<Board['pours']>[number]]
  b.zones = [{ layer: 'F.Cu', net: 3, polys: [box(2, 2, 12, 20)], filled: true, pour: 0 } as Zone]
  const v = say(b, /J1 Pad 1/).filter(x => x.kind === 'short')
  ok(v.length === 1 && v[0].severity === 'error' && /Flächen neu füllen/.test(v[0].text), 'bleibt ein Kurzschluss, mit der wahrscheinlichen Ursache')
  b.footprints = [fp('F2', [smd('1', 32, 10, 1), smd('2', 35, 10, 2)], { lib: 'x:PCB_fuse', graphics: [{ layer: 'F.Cu', shape: { t: 'line', a: { x: 32, y: 10 }, b: { x: 35, y: 10 }, w: 0.25 } }] })]
  ok(!say(b, /Gezeichnetes Kupfer/).length, 'Leiterbahnsicherung verbindet ihre Pads mit Absicht')
}

console.log('Eine Lage: Grenzen von JLCPCB')
{
  // jlcpcb.com/capabilities/pcb-capabilities, abgelesen 25.12.2026: 1-layer 0,3–6,3 mm Bohrung, 0,3/0,5 mm Via, 606 × 510 mm
  const b = base(); b.copperLayers = ['F.Cu']; b.source = 'kicad'
  const f = fabFor(b); ok(f.drillMin === 0.3 && f.viaDrill === 0.3 && f.viaDia === 0.5 && f.maxSize.join() === '606,510' && rulesOf(b).viaDrill === 0.3, 'Bohrung ab 0,3 mm, höchstens 606 × 510 mm')
  b.footprints = [fp('J1', [{ ...thru('1', 10, 10, 1, 0.25, 1), layers: ['F.Cu', 'F.Mask'] }])]
  ok(say(b, /Bohrung 0,25 mm, Minimum 0,3 mm/).length === 1, 'Bohrung 0,25 mm ist ein Fehler')
  ok(fabFor(base()).drillMin === 0.15 && fabFor(base()).maxSize.join() === '670,600', 'zwei Lagen unverändert')
  const big = base(640, 400); big.copperLayers = ['F.Cu']; ok(say(big, /größer als das Maximum 606 × 510/).length === 1 && !say(base(640, 400), /größer als/).length, '640 × 400 mm: einlagig zu groß, zweilagig nicht')
}

console.log('Netzspannung')
{
  const nets = ['', 'ACIN1', 'ACIN2', 'HV', 'AGND1', 'SDA'], b = base(60, 40, nets)
  const mov = fp('U$1', [thru('1', 5, 5, 1), thru('2', 5, 15, 2)], { value: 'MOV' })
  b.footprints = [mov]; ok([1, 2].every(n => mainsOf(b).hot.get(n)?.sure === false), 'Varistor „MOV" an ACIN1/ACIN2: Netzspannung vermutet, nicht behauptet')
  b.nets = ['', 'VIN', 'GND', 'HV', 'AGND1', 'SDA']; ok(!mainsOf(b).hot.size, 'Varistor an VIN und GND: keine Netzspannung')
  const dc = (name: string) => { const q = base(60, 40, ['', 'AC_L', 'AC_N', name, 'PRI_MINUS', 'SDA'])
    q.footprints = [fp('BR1', [thru('1', 5, 5, 1), thru('2', 5, 15, 2), thru('3', 15, 5, 3), thru('4', 15, 15, 4)]), fp('J2', [thru('1', 15, 10 - 1.95, 5, 0.6, 1)])]; return q }
  // Pad 3 (r 1 mm) bei y 5, J2 (r 0,5 mm) bei y 8,05 → 1,55 mm; mit 3 mm Abstand liegt der Wert zwischen 2,5 und 3,2 mm
  const near = (name: string) => { const q = dc(name); q.footprints[1].pads[0].at.y = 5 + 1 + 0.5 + 2.8; q.footprints[1].at.y = 9.3; return mainsChecks(q) }
  const u = near('HV_BUS'), k = near('+325V')
  ok(u.some(v => /Offene Frage.*HV_BUS/.test(v.text) && v.severity === 'warn'), 'Spannung hinter dem Gleichrichter unbekannt: offene Frage statt stiller 250 V')
  ok(!k.some(v => /Offene Frage/.test(v.text)) && k.some(v => /\+325V/.test(v.text) && /325 V Gleichspannung/.test(v.text) && v.limit === 3.25), 'Netzname nennt 325 V: 2,8 mm reichen nicht, nötig 3,25 mm')
  ok(mainsLimits(2, 320).creepBasic === 3.2 && mainsLimits(2, 500).creepBasic === 5 && mainsLimits(2, 250).creepBasic === 2.5 && mainsLimits(2, 400).creepReinforced === 8, 'Kriechstrecken nach IEC 60664-1: 250/320/400/500 V → 2,5/3,2/4/5 mm')
  // Große Platine mit vielen runden Pads: früher standen dieselben Kanten in jeder Rasterzelle (Sekunden)
  const m = base(95, 60, ['', 'AC_L', 'AC_N', 'GND'])
  for (let i = 0; i < 12; i++) m.footprints.push(fp('X' + i, [thru('1', 4 + i * 2.5, 5, 1 + i % 2)]), fp('Y' + i, [thru('1', 60 + i * 2.5, 50, 3)]))
  const ring: Vec2[] = Array.from({ length: 2400 }, (_, i) => { const a = i / 2400 * 2 * Math.PI; return { x: 70 + 22 * Math.cos(a), y: 30 + 22 * Math.sin(a) } })
  m.zones = ['F.Cu', 'B.Cu'].map(layer => ({ layer, net: 3, polys: [ring], filled: true }) as Zone)
  const t = Date.now(), c = mainsClosest(m, mainsOf(m), 40), ms = Date.now() - t, want = Math.hypot(70 - 31.5, 30 - 5) - 22 - 1
  ok(!!c && Math.abs(c.gap - want) < 0.03, `engste Stelle ${c?.gap.toFixed(2)} mm, von Hand ${want.toFixed(2)} mm`)
  ok(ms < 700, `Suche in ${ms} ms`)
}

console.log('Schlitz am Knick')
{
  // Schlitz 1 × 30 mm quer in der Fläche unten; die Bahn hat ihren Knick genau am Beginn bzw. mitten im Schlitz
  const run = (bend: number) => { const b = base(60, 50); b.tracks = [{ a: { x: 10, y: 25 }, b: { x: bend, y: 25 }, w: 0.2, layer: 'F.Cu', net: 1 }, { a: { x: 50, y: 25 }, b: { x: bend, y: 25 }, w: 0.2, layer: 'F.Cu', net: 1 }]
    b.zones = [{ layer: 'B.Cu', net: 3, polys: [box(1, 1, 59, 49)], holes: [[box(30, 10, 31, 40)]], filled: true } as Zone]; return analyzeEmc(b).slots ?? [] }
  for (const x of [20, 30, 30.5, 31]) { const s = run(x); ok(s.length === 1 && Math.abs(s[0].at.x - 30.5) < 0.2 && Math.abs(s[0].width - 1) < 0.25, `Stoßstelle bei x = ${x}: Schlitz bei ${s[0]?.at.x.toFixed(2)}, ${s[0]?.width.toFixed(2)} mm breit`) }
}

console.log('Bauteilart aus dem Bibliotheksnamen')
{
  // Wert ist nur eine Hausnummer, die Bibliothek nennt den Laderegler: Er braucht keinen 100-nF-Kondensator am Versorgungspin
  const b = base(40, 30, ['', '+5V', 'BAT', 'GND'])
  const part = (ref: string, props: Record<string, string>) => fp(ref, ['1', '2', '3', '4'].map((n, i) => smd(n, 10 + i * 2, ref === 'U1' ? 10 : 20, [1, 2, 3, 3][i])), { value: 'X100', props })
  b.footprints = [part('U1', { LibRef: 'TP4056' }), part('U2', {})]
  const r = analyzeDecaps(b, new Set([3]), () => false)
  ok(r.skipped.some(x => x.ref === 'U1') && !r.skipped.some(x => x.ref === 'U2'), 'Laderegler nach LibRef erkannt, das unbekannte Teil nicht')
}

console.log('Masselage, Aufdruck, Hinweise')
{
  const b = base(40, 30, ['', 'SIGNAL_GNDSENSE_EN', 'PE', 'AGND', '/Netzteil/GND']); b.copperLayers = ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu']
  b.footprints = [fp('U1', [smd('1', 5, 5, 3), smd('2', 7, 5, 4), smd('3', 9, 5, 4), smd('4', 11, 5, 1), smd('5', 13, 5, 1), smd('6', 15, 5, 1)])]
  ok(guessGround(b) === '/Netzteil/GND' && suggestPlanes(b)[0]?.net === '/Netzteil/GND', 'Masse auch mit Blattpfad, nicht jedes Netz mit „GND" im Namen')
  b.nets = ['', 'SIGNAL_GNDSENSE_EN', 'PE']; ok(guessGround(b) === '', 'ohne Masse kein Ersatz (auch nicht der Schutzleiter)')
  for (const k of ['chip', 'dual', 'quad'] as const) { const f = genFootprint({ ...defaultFpSpec(k), name: k }), q = base(); q.footprints = [{ ...f, ref: 'U1', at: { x: 20, y: 15 }, pads: f.pads.map(p => ({ ...p, at: { x: p.local.x + 20, y: p.local.y + 15 } })), graphics: f.graphics.map(g => ({ ...g, shape: JSON.parse(JSON.stringify(g.shape), (n, v) => n === 'x' ? v + 20 : n === 'y' ? v + 15 : v) })), texts: [] } as Footprint]
    ok(!say(q, /Bestückungsdruck/).length, `eigene Bauform ${k}: Aufdruck weit genug von der Lötstopp-Öffnung`) }
  const demo = importBoard('demo.kicad_pcb', new TextEncoder().encode(demoKicadPcb())), d = runDrc(demo)
  ok(d.errors + d.warnings === 0 && runDfm(demo).items.some(i => i.id === 'polarity' && i.state === 'ok'), 'Demo: Polung überall aufgedruckt, Regelprüfung leer')
  const side = importBoard('x.kicad_pcb', new TextEncoder().encode(`(kicad_pcb (version 20221018) (generator t) (general (thickness 1.6)) (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (37 "F.SilkS" user) (44 "Edge.Cuts" user)) (net 0 "") (net 1 "A")
    ${[['R1', 10], ['R2', 40], ['R3', 70]].map(([r, x]) => `(footprint "T:R" (layer "F.Cu") (at ${x} 10) (property "Reference" "${r}") (attr smd) (pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu" "F.Mask") (net 1 "A")))`).join('\n')}
    (gr_text "230V AC" (at 20 20) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))
    (gr_rect (start 0 0) (end 40 30) (stroke (width 0.1) (type default)) (fill none) (layer "Edge.Cuts")))`))
  const n = importNotes(side.warnings), beside = n.find(x => /vollständig neben/.test(x.text))
  ok(!!beside && /^1 von 3 .*\(R3\)/.test(beside.text) && beside.topic === 'Bauteile', 'KiCad: Teil neben der Platine genannt, das auf der rechten Kante nicht')
  ok(n.some(x => x.topic === 'Netzspannung' && x.level === 'wichtig' && /NICHT geprüft/.test(x.text)), 'KiCad: Aufdruck „230V AC" ohne passenden Netznamen wird genannt')
}
console.log(failed ? `\n${failed} FEHLER` : '\nLücken der Geometrieprüfung: alles in Ordnung')
process.exit(failed ? 1 : 0)
