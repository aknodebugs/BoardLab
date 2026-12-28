// Fertigungs- und Bestückungsprüfung:  npx tsx tests/dfm.ts
import { runDfm, DFM_ORDER, type DfmId, type DfmItem } from '../src/core/dfm'
import { ecGap, gapGroup, jlcGap, screwFor } from '../src/core/dfm/limits'
import { AreaIndex, overlapDepth, perimeter, polyGap } from '../src/core/dfm/shapes'
import { contact } from '../src/core/dfm/solder'
import { buildCtx } from '../src/core/dfm/types'
import { bodySig } from '../src/core/modelBody'
import { emptyBoard } from '../src/core/schematic/toBoard'
import { add, padOutline, polyArea, rotate } from '../src/core/geom'
import type { Board, Footprint, Graphic, Pad, Side, Vec2, Zone } from '../src/core/model'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const base = (w = 80, h = 60): Board => { const b = emptyBoard('t', w, h); b.nets = ['', 'A', 'B', 'GND', 'C']; return b }
const pad = (num: string, x: number, y: number, w: number, h: number, net: number, more: Partial<Pad> = {}): Pad => ({ num, type: 'smd', shape: 'rect', at: { x, y }, local: { x, y }, rot: 0, size: { x: w, y: h }, rratio: 0, layers: ['F.Cu', 'F.Mask', 'F.Paste'], net, ...more })
const thru = (num: string, x: number, y: number, d: number, size: number, net: number, more: Partial<Pad> = {}) => pad(num, x, y, size, size, net, { type: 'thru', shape: 'circle', drill: { d }, layers: ['F.Cu', 'B.Cu', 'F.Mask', 'B.Mask'], ...more })
/** Bauteil mit lokalen Pads an eine Stelle setzen */
const fp = (ref: string, lib: string, at: Vec2, pads: Pad[], more: Partial<Footprint> = {}): Footprint => {
  const rot = more.rot ?? 0, side: Side = more.side ?? 'top', flip = (l: string) => side === 'bottom' && !pads.some(p => p.type === 'thru') ? l.replace(/^F\./, 'B.') : l
  return { ref, value: '', lib, at, rot, side, pads: pads.map(p => ({ ...p, rot: p.rot + rot, at: add(at, rotate(p.local, rot)), layers: p.layers.map(flip) })), graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: pads.some(p => p.type === 'thru'), ...more }
}
const R0402 = (ref: string, x: number, y: number, n1 = 1, n2 = 2, more: Partial<Footprint> = {}) => fp(ref, 'Resistor_SMD:R_0402_1005Metric', { x, y }, [pad('1', -0.5, 0, 0.55, 0.6, n1), pad('2', 0.5, 0, 0.55, 0.6, n2)], more)
const rect = (x0: number, y0: number, x1: number, y1: number): Vec2[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]
const zone = (net: number, p: Vec2[], layer = 'F.Cu', holes?: Vec2[][]): Zone => ({ layer, net, polys: [p], ...(holes ? { holes: [holes] } : {}), filled: true })
const line = (layer: string, x0: number, y0: number, x1: number, y1: number, w = 0.15): Graphic => ({ layer, shape: { t: 'line', a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, w } })
const of = (b: Board, id: DfmId): DfmItem[] => runDfm(b).items.filter(i => i.id === id)
const hit = (b: Board, id: DfmId, level?: 'warn' | 'info', key = '') => of(b, id).some(i => i.state === 'finding' && (!level || i.level === level) && i.key.startsWith(key))
const state = (b: Board, id: DfmId) => of(b, id).map(i => i.state).join()

console.log('Grundsatz')
{
  const r = runDfm(base())
  ok(DFM_ORDER.every(id => r.items.some(i => i.id === id)), 'jede Prüfung liefert eine Zeile')
  ok(r.warnings === 0 && r.hints === 0, 'leere Platine: kein Befund')
  const open = r.items.filter(i => i.state === 'open')
  ok(['partGap', 'screw', 'viaInPad', 'tombstone', 'panel', 'polarity'].every(id => open.some(i => i.id === id)) && open.every(i => i.text.length > 15), 'was es nicht gibt, heißt „nicht geprüft" mit Grund, nicht „in Ordnung"')
  const b = base(); b.footprints.push(R0402('R1', 10, 10), R0402('R2', 10, 10.6))
  ok(runDfm(b).items.filter(i => i.state === 'finding').every(i => i.limit && i.source), 'jeder Befund nennt Grenze und Fundstelle')
}

console.log('Hilfen')
{
  const a = new AreaIndex([zone(3, rect(0, 0, 10, 10), 'F.Cu', [rect(4, 4, 6, 6)])])
  ok(a.at(2, 2) === 3 && a.at(5, 5) === undefined && a.at(11, 5) === undefined, 'Flächenabfrage: innen, Aussparung, außen')
  ok(Math.abs(overlapDepth(rect(0, 0, 2, 2), rect(1.5, 0, 4, 2)) - 0.5) < 1e-9 && overlapDepth(rect(0, 0, 2, 2), rect(2.1, 0, 4, 2)) === 0, 'Eindringtiefe 0,5 mm und keine Berührung')
  const L = [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 1 }, { x: 1, y: 1 }, { x: 1, y: 4 }, { x: 0, y: 4 }]
  ok(overlapDepth(L, rect(2, 2, 3, 3)) === 0 && Math.abs(polyGap(L, rect(2, 2, 3, 3)).d - 1) < 1e-9, 'Teil in der Ecke eines L: keine Kollision, 1 mm Luft')
  ok(screwFor(3.2)?.name === 'M3' && screwFor(4.3)?.name === 'M4' && !screwFor(1.5) && !screwFor(8), 'Loch 3,2 mm gehört zu M3, 4,3 mm zu M4')
  const chip = { kind: 'chipR', l: 1, w: 0.5 } as never, qfn = { kind: 'qfn', l: 5, w: 5 } as never
  ok(jlcGap(gapGroup(chip, 2), gapGroup(qfn, 33)) === 1 && jlcGap('small', 'small') === 0.15 && jlcGap('bga', 'bga') === 2 && ecGap({ pk: chip, g: 'small' }, { pk: chip, g: 'small' }) === 0.15, 'Abstände wie auf den Seiten von JLCPCB und Eurocircuits')
}

console.log('Bauteile')
{
  const two = (dy: number, more: Partial<Footprint> = {}) => { const b = base(); b.footprints.push(R0402('R1', 10, 10), R0402('R2', 10, 10 + dy, 1, 2, more)); return b }
  ok(hit(two(0.7), 'partGap', 'warn', 'near'), 'zwei 0402 mit 0,1 mm Abstand der Pads: Warnung')
  ok(state(two(0.8), 'partGap') === 'ok', 'mit 0,2 mm: in Ordnung')
  ok(hit(two(0.1), 'partGap', 'warn', 'hit'), 'Körper ineinander: Warnung')
  {
    // Körper aus einem automatisch gesuchten Modell ragt über den Nachbarn: Hinweis; steht das Modell in der Datei: Warnung
    const body = { sig: '', minX: -3, minY: -3, maxX: 3, maxY: 3, z0: 0, z1: 5 }, big = (more: Partial<Footprint>) => { const b = base(); b.footprints.push(fp('J9', 'Lib:STECKER', { x: 40, y: 10 }, [pad('1', -1, 0, 1, 1, 1), pad('2', 1, 0, 1, 1, 2)], more), R0402('R9', 43, 10)); const f = b.footprints[0]; f.body = { ...body, sig: bodySig(f) }; return b }
    const f = of(big({ found: { path: 'x.step', offset: [0, 0, 0], scale: [1, 1, 1], rotate: [0, 0, 0], src: 'kicad' } }), 'partGap'), g = of(big({}), 'partGap')
    ok(f.some(i => i.key.startsWith('hit') && i.level === 'info' && /automatisch gesucht/.test(i.text)) && g.some(i => i.key.startsWith('hit') && i.level === 'warn'), 'Kollision mit automatisch gesuchtem 3D-Modell: Hinweis statt Warnung')
  }
  ok(!hit(two(0.1, { side: 'bottom' }), 'partGap'), 'dieselbe Stelle auf der Gegenseite: keine Kollision')
  ok(!hit(two(0, { dnp: true }), 'partGap'), 'Bestückungsvariante (nicht bestückt) an derselben Stelle: keine Kollision')
  // Durchsteckbeine unter einem SMD-Teil der Gegenseite
  const hd = fp('J1', 'Connector_PinHeader_2.54mm:PinHeader_1x02_P2.54mm_Vertical', { x: 20, y: 20 }, [thru('1', 0, 0, 1, 1.7, 1), thru('2', 0, 2.54, 1, 1.7, 2)])
  const b = base(); b.footprints.push(hd, R0402('R1', 20, 20, 1, 2, { side: 'bottom' }))
  ok(of(b, 'partGap').some(i => i.key.startsWith('hit') && /Beinen/.test(i.text)), 'SMD-Teil unten auf dem Bein einer Stiftleiste oben: gemeldet')
  const c = base(); c.footprints.push(hd, R0402('R1', 21.7, 20, 1, 2, { side: 'bottom', rot: 90 }))
  ok(hit(c, 'solderAccess') && !hit(c, 'partGap'), 'daneben auf der Lötseite: Hinweis zum Handlöten')
  const d = base(); d.footprints.push(hd, R0402('R1', 24, 20, 1, 2, { side: 'bottom' }))
  ok(state(d, 'solderAccess') === 'ok', 'mit 2 mm Platz: in Ordnung')
  // Überstehendes Modul mit bekannter Unterkante
  const mod = (z0: number) => { const m = base(); m.footprints.push(fp('M1', 'x:MODUL', { x: 30, y: 30 }, [thru('1', -9, -6, 1, 1.7, 1), thru('2', 9, -6, 1, 1.7, 2), thru('3', 9, 6, 1, 1.7, 3), thru('4', -9, 6, 1, 1.7, 4), thru('5', 0, 7, 1, 1.7, 1)], { solids: [{ pts: rect(-10, -8, 10, 8), z0, z1: z0 + 2 }] }), R0402('R1', 30, 30)); return m }
  ok(of(mod(0.5), 'partHeight').some(i => i.state === 'finding') && state(mod(3), 'partHeight') === 'ok', 'Teil unter einem Modul: 0,5 mm hoch zu knapp, 3 mm hoch in Ordnung')
}

console.log('Schrauben')
{
  const h = (more: (b: Board) => void, net = 0) => { const b = base(); b.footprints.push(fp('H1', 'MountingHole:MountingHole_3.2mm_M3', { x: 20, y: 20 }, [net ? thru('1', 0, 0, 3.2, 6, net) : pad('', 0, 0, 3.2, 3.2, 0, { type: 'np_thru', shape: 'circle', drill: { d: 3.2 }, layers: ['F.Mask', 'B.Mask'] })])); more(b); return b }
  ok(state(h(() => {}), 'screw') === 'ok', 'freies M3-Loch: in Ordnung')
  ok(hit(h(b => b.footprints.push(R0402('R1', 22.4, 20))), 'screw', 'warn', 'part|head'), 'Widerstand 2,4 mm neben der Lochmitte: unter dem Kopf (Ø 5,5 mm)')
  ok(hit(h(b => b.footprints.push(R0402('R1', 23.6, 20))), 'screw', 'info', 'part|washer'), 'bei 3,6 mm nur unter der Scheibe (Ø 7 mm)')
  ok(hit(h(b => b.tracks.push({ layer: 'F.Cu', a: { x: 22.3, y: 10 }, b: { x: 22.3, y: 30 }, w: 0.2, net: 1 })), 'screw', 'warn', 'cu|head'), 'Leiterbahn unter dem Kopf: Warnung')
  ok(!hit(h(b => b.zones.push(zone(3, rect(5, 5, 40, 40), 'F.Cu', [rect(17.8, 17.8, 22.2, 22.2)]))), 'screw'), 'Massefläche an einem Loch ohne Netz: keine Meldung')
  ok(hit(h(b => b.zones.push(zone(1, rect(5, 5, 40, 40), 'F.Cu', [rect(18, 18, 22, 22)]))), 'screw', 'warn', 'cu|head'), 'Fläche eines anderen Netzes unter dem Kopf: Warnung')
  ok(!hit(h(b => b.zones.push(zone(3, rect(5, 5, 40, 40))), 3), 'screw'), 'Loch und Fläche am selben Netz: keine Meldung')
}

console.log('Druck und Lack')
{
  const led = (ref: string, g: Graphic[]) => fp(ref, 'LED_SMD:LED_0603_1608Metric', { x: 20, y: 20 }, [pad('1', -0.8, 0, 0.8, 0.95, 1), pad('2', 0.8, 0, 0.8, 0.95, 2)], { graphics: g })
  const sym = [line('F.SilkS', 19.5, 19.2, 20.5, 19.2), line('F.SilkS', 19.5, 20.8, 20.5, 20.8)], bar = line('F.SilkS', 18.4, 19.2, 18.4, 20.8), one = (g: Graphic[]) => { const b = base(); b.footprints.push(led('D1', g)); return b }
  ok(hit(one(sym), 'polarity', 'warn', 'none') && state(one([...sym, bar]), 'polarity') === 'ok', 'LED ohne Zeichen gemeldet, mit Balken an der Kathode in Ordnung')
  const tri = [line('F.SilkS', 19.7, 19.7, 19.7, 20.3, 0.1), line('F.SilkS', 19.7, 19.7, 20.2, 20, 0.1), line('F.SilkS', 19.7, 20.3, 20.2, 20, 0.1), line('F.SilkS', 20.2, 19.7, 20.2, 20.3, 0.1)]
  ok(!hit(one([...sym, ...tri]), 'polarity', 'warn') && hit(one([...sym, ...tri]), 'polarity', 'info', 'under'), 'kleines Diodenzeichen unter dem Körper: erkannt, aber nach dem Bestücken verdeckt')
  ok(hit(one([line('F.SilkS', 18, 20, 22, 20)]), 'silkPad', 'info', 'on|top') && state(one([bar]), 'silkPad') === 'ok', 'Linie über den Pads gemeldet, Balken daneben nicht')
  // Lötstoppsteg: Öffnung je Seite 0,05 mm größer als das Pad
  const row = (gap: number, look?: string, n2 = 2) => { const b = base(); if (look) b.look = { mask: look }; b.footprints.push(fp('U1', 'x:IC', { x: 20, y: 20 }, [pad('1', 0, 0, 0.3, 1, 1), pad('2', 0.3 + gap, 0, 0.3, 1, n2)])); return b }
  ok(hit(row(0.1), 'maskWeb', 'warn', 'none') && hit(row(0.15), 'maskWeb', 'info', 'thin') && state(row(0.22), 'maskWeb') === 'ok', 'kein Steg, 0,05 mm Steg, 0,12 mm Steg')
  ok(hit(row(0.22, 'black'), 'maskWeb', 'info', 'thin'), 'schwarzer Lack braucht 0,13 mm')
  ok(!hit(row(0.1, undefined, 1), 'maskWeb'), 'Pads am selben Netz: kein Steg nötig')
  const bare = base(); bare.footprints.push(R0402('R1', 20, 20, 1, 2, {}), R0402('R2', 40, 20, 1, 2)); bare.footprints[0].pads[0].maskGrow = 0.3; bare.tracks.push({ layer: 'F.Cu', a: { x: 15, y: 20.6 }, b: { x: 19.5, y: 20.6 }, w: 0.2, net: 2 })
  ok(hit(bare, 'maskCopper', 'warn'), 'fremde Leiterbahn in einer weit geöffneten Lötstopp-Öffnung')
  bare.footprints[0].pads[0].maskGrow = undefined
  ok(state(bare, 'maskCopper') === 'ok', 'mit normaler Öffnung: in Ordnung')
}

console.log('Vias')
{
  const v = (x: number, more: object = {}, layers = 2) => { const b = base(); if (layers === 6) { b.copperLayers = ['F.Cu', 'In1.Cu', 'In2.Cu', 'In3.Cu', 'In4.Cu', 'B.Cu'] } b.footprints.push(R0402('R1', 20, 20)); b.vias.push({ at: { x, y: 20 }, d: 0.5, drill: 0.3, net: 2, ...more }); return b }
  ok(hit(v(20.5), 'viaInPad', 'warn', 'small'), 'Via in der Mitte eines 0402-Pads: Warnung')
  ok(state(v(20.5, {}, 6), 'viaInPad') === 'ok' && /füllt/.test(of(v(20.5, {}, 6), 'viaInPad')[0].text), '6 Lagen: JLCPCB füllt Vias im Pad, steht im Text')
  // Padkante bei 20,775 mm, Öffnung bei 20,825 mm
  ok(hit(v(20.9), 'viaNearPad', 'warn', 'cut') && hit(v(21.1), 'viaNearPad', 'info', 'near') && state(v(21.3), 'viaNearPad') === 'ok', 'Bohrung angeschnitten, 0,175 mm daneben, 0,375 mm daneben')
  ok(hit(v(21.2, { tentTop: false }), 'viaNearPad', 'warn', 'open') && !hit(v(21.2, { tentBottom: false }), 'viaNearPad', 'warn'), 'offenes Via ohne Lacksteg: Warnung nur auf der offenen Seite')
}

console.log('Kupfer und Wärme')
{
  const t = (z: Zone[]) => { const b = base(); b.footprints.push(R0402('R1', 20, 20)); b.tracks.push({ layer: 'F.Cu', a: { x: 20.5, y: 20 }, b: { x: 25, y: 20 }, w: 0.2, net: 2 }); b.zones.push(...z); return b }
  ok(hit(t([zone(1, rect(15, 17, 19.95, 23))]), 'tombstone', 'warn'), '0402: ein Pad voll in der Fläche, das andere an einer Bahn')
  // Wärmefalle: Aussparung um das Pad, zwei Stege links und rechts
  const relief = [zone(1, rect(15, 17, 19.95, 23), 'F.Cu', [rect(19, 19.4, 19.945, 20.6)]), zone(1, rect(18.9, 19.9, 19.3, 20.1))]
  ok(state(t(relief), 'tombstone') === 'ok', 'mit Wärmefalle: in Ordnung')
  const j = (solid: boolean) => { const b = base(); b.footprints.push(fp('J1', 'Connector_PinHeader_2.54mm:PinHeader_1x02_P2.54mm_Vertical', { x: 20, y: 20 }, [thru('1', 0, 0, 1, 1.7, 3), thru('2', 0, 2.54, 1, 1.7, 2)])); b.zones.push(zone(3, rect(10, 10, 30, 21.2), 'B.Cu', solid ? undefined : [rect(18.8, 18.8, 21.15, 21.15)])); return b }
  ok(hit(j(true), 'heatPads', undefined, 'solid') && state(j(false), 'heatPads') === 'ok', 'Bein ohne Wärmefalle in der Fläche: Hinweis')
  const k = (x: number, y: number) => { const b = base(); b.tracks.push({ layer: 'F.Cu', a: { x: 10, y: 10 }, b: { x: 20, y: 10 }, w: 0.2, net: 1 }, { layer: 'F.Cu', a: { x: 20, y: 10 }, b: { x, y }, w: 0.2, net: 1 }); return b }
  ok(hit(k(15, 15), 'acid', 'info') && state(k(20, 20), 'acid') === 'ok' && state(k(25, 15), 'acid') === 'ok', 'Knick mit 45° Innenwinkel gemeldet, 90° und 135° nicht')
}

console.log('Paste')
{
  // Flächenverhältnis L·B / (2·t·(L + B)): 0,2 × 0,8 mm bei 0,12 mm = 0,667; 0,18 × 0,6 mm = 0,577 (bei 0,10 mm 0,692); 0,15 × 0,4 mm bei 0,10 mm = 0,545
  const p = (w: number, h: number) => { const b = base(); b.footprints.push(fp('U1', 'x:IC', { x: 20, y: 20 }, [pad('1', 0, 0, w, h, 1), pad('2', 1, 0, w, h, 2)])); return b }
  ok(state(p(0.2, 0.8), 'paste') === 'ok', '0,2 × 0,8 mm: Verhältnis 0,667 reicht')
  const thin = of(p(0.18, 0.6), 'paste')[0]
  ok(thin.key === 'thin' && Math.abs(thin.spots![0].value! - 0.5769) < 1e-3, '0,18 × 0,6 mm: 0,577, dünnere Schablone nötig')
  const tiny = of(p(0.15, 0.4), 'paste')[0]
  ok(tiny.key === 'tiny' && Math.abs(tiny.spots![0].value! - 0.5455) < 1e-3, '0,15 × 0,4 mm: 0,545 auch bei 0,10 mm zu klein')
}

console.log('Platine')
{
  const d = (drill: number, T = 1.6) => { const b = base(); b.thickness = T; b.vias.push({ at: { x: 10, y: 10 }, d: drill + 0.2, drill, net: 1 }); return b }
  ok(state(d(0.2), 'holes') === 'ok' && hit(d(0.15), 'holes', 'info') && hit(d(0.15, 2), 'holes', 'warn'), 'Dicke zu Bohrung: 8:1 in Ordnung, 10,7:1 Hinweis, 13,3:1 Warnung')
  ok(state(d(0), 'holes') === 'open', 'Bohrung ohne Durchmesser: nicht geprüft statt Fehler')
  const slot = (dx: number, w: number, type: Pad['type'] = 'thru') => { const b = base(); b.footprints.push(fp('J1', 'x:USB', { x: 20, y: 20 }, [thru('1', 0, 0, dx, 3, 1, { type, drill: { d: dx, w }, shape: 'rect' })])); return b }
  ok(hit(slot(1.5, 0.4), 'slots', 'warn', 'narrow') && state(slot(1.5, 0.6), 'slots') === 'ok' && hit(slot(1, 0.7), 'slots', 'info', 'short'), 'Langloch mit Kupfer: 0,4 mm zu schmal, 0,6 mm gut, 0,7 × 1 mm zu kurz')
  ok(hit(slot(3, 0.9, 'np_thru'), 'slots', 'info', 'tight') && hit(slot(3, 0.6, 'np_thru'), 'slots', 'warn', 'narrow'), 'Langloch ohne Kupfer: 0,9 mm Hinweis, 0,6 mm Warnung')
  const o = base().bbox, half = base(); half.footprints.push(fp('J1', 'x:M', { x: o.minX, y: o.minY + 20 }, [thru('1', 0, 0, 1, 1.7, 1)]))
  ok(hit(half, 'slots', 'info', 'half'), 'halbe Bohrung am Rand erkannt')
  const e = (x: number) => { const b = base(); b.tracks.push({ layer: 'F.Cu', a: { x: o.minX + x, y: o.minY + 10 }, b: { x: o.minX + x, y: o.minY + 30 }, w: 0.2, net: 1 }); return b }
  ok(hit(e(0.2), 'edgeCopper', 'warn', 'edge') && /V-Nut reicht das nicht/.test(of(e(0.4), 'edgeCopper')[0].text) && /reicht für Fräsen und V-Nut/.test(of(e(0.6), 'edgeCopper')[0].text), 'Kupfer zur Kante: 0,1 mm Fehler, 0,3 mm nur gefräst, 0,5 mm auch V-Nut')
  // Nutzen: V-Nut quer über die Platte
  const cut = (x: number, w = 80, h = 80) => { const b = base(w, h), q = b.bbox, m = (q.minX + q.maxX) / 2; b.graphics.push(line('Cmts.User', m, q.minY, m, q.maxY, 0.1)); b.texts.push({ layer: 'Cmts.User', text: 'V-CUT', at: { x: m, y: q.minY - 2 }, rot: 0, size: 1, thickness: 0.15, mirror: false }); b.tracks.push({ layer: 'F.Cu', a: { x: m + x, y: q.minY + 10 }, b: { x: m + x, y: q.minY + 30 }, w: 0.2, net: 1 }); return b }
  ok(hit(cut(0.3), 'edgeCopper', 'warn', 'vcut') && !hit(cut(0.6), 'edgeCopper'), 'Leiterbahn 0,2 mm neben der V-Nut gemeldet, 0,5 mm nicht')
  ok(!hit(cut(5), 'panel', 'warn') && hit(cut(5, 60, 60), 'panel', 'warn', 'bad'), 'Nutzen mit V-Nut: 80 × 80 mm gut, 60 × 60 mm zu klein')
  const con = base(); con.footprints.push(R0402('R1', o.minX + 2, 20), R0402('R2', o.maxX - 2, 30), R0402('R3', 20, o.minY + 1), R0402('R4', 20, o.maxY - 1))
  ok(hit(con, 'conveyor', 'info') && state((() => { const b = base(); b.footprints.push(R0402('R1', (o.minX + o.maxX) / 2, (o.minY + o.maxY) / 2)); return b })(), 'conveyor') === 'ok', 'Teile an allen Kanten: Rand nötig, in der Mitte nicht')
}

console.log('Grenzfälle')
{
  const G = (b: Board) => { b.copperLayers = ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu']; return b }, o = base().bbox
  // Großes Pad, das nur an einem Steg hängt; Via weit unten im hohen, schmalen Pad
  const tall = (rot: number, via?: Vec2) => { const b = base(); b.footprints.push(fp('U1', 'x:TAB', { x: 20, y: 20 }, [pad('1', 0, 0, 1, 6, 1), pad('2', 6, 0, 1, 1, 2)], { rot })); const e = add({ x: 20, y: 20 }, rotate({ x: 0, y: -3.4 }, rot)); b.zones.push(zone(1, rect(e.x - 0.2, e.y - 0.45, e.x + 0.2, e.y + 0.45))); if (via) b.vias.push({ at: add({ x: 20, y: 20 }, rotate(via, rot)), d: 0.5, drill: 0.3, net: 1 }); return b }
  ok(hit(tall(0), 'heatPads', 'info', 'one') && !hit(tall(0, { x: 0, y: 2.5 }), 'heatPads') && !hit(tall(90, { x: 0, y: 2.5 }), 'heatPads'), 'hohes Pad 1 × 6 mm: Via 2,5 mm neben der Mitte zählt, auch gedreht')
  // Zwei Pads derselben Stelle, Drehung und Breite, aber verschieden hoch
  const same = base(), c = (h: number) => pad('1', 0, 0, 1, h, 1); same.footprints.push(fp('U1', 'x:A', { x: 20, y: 20 }, [c(1)]), fp('U2', 'x:B', { x: 20, y: 20 }, [c(4)])); same.zones.push(zone(1, rect(15, 21.9, 25, 24)))
  const ctx = buildCtx(same), low = contact(ctx, same.footprints[0].pads[0], 'F.Cu'), high = contact(ctx, same.footprints[1].pads[0], 'F.Cu')
  ok(low.frac === 0 && high.frac > 0, `gestapelte Pads: Anbindung je Pad gerechnet (${low.frac} und ${high.frac.toFixed(2)})`)
  // Wärmepad auf einem Nutzen: zwei Bauteile gleichen Namens
  const qfn = (ref: string, x: number, paste: boolean) => fp(ref, 'x:QFN-8_EP', { x, y: 20 }, [...[-1.5, -0.5, 0.5, 1.5].flatMap((y, i) => [pad(String(i + 1), -2.5, y, 0.6, 0.3, 1), pad(String(8 - i), 2.5, y, 0.6, 0.3, 2)]), pad('9', 0, 0, 3, 3, 3, { layers: ['F.Cu', 'F.Mask'] }), pad('', 0, 0, paste ? 2.9 : 2.2, paste ? 2.9 : 2.2, 0, { layers: ['F.Paste'] })])
  const twin = (a: string, z: string) => { const b = base(); b.footprints.push(qfn(a, 20, true), z ? fp(z, 'x:R', { x: 50, y: 20 }, [pad('1', 0, 0, 1, 1, 1)]) : fp('', 'x:R', { x: 50, y: 20 }, [pad('1', 0, 0, 1, 1, 1)])); return b }
  ok(hit(twin('U1', 'R1'), 'paste', 'warn', 'full') && hit(twin('U1', 'U1'), 'paste', 'warn', 'full') && hit(twin('', ''), 'paste', 'warn', 'full'), 'zu viel Paste am Wärmepad: auch bei doppeltem oder leerem Bezeichner gemeldet')
  // Flaches Sackloch im Pad: 0,1 mm Bohrung, eine Lage tief
  const blind = (span?: [string, string]) => { const b = G(base()); b.footprints.push(R0402('R1', 20, 20)); for (const y of [19.85, 20, 20.15]) b.vias.push({ at: { x: 20.5, y }, d: 0.3, drill: 0.12, net: 2, ...(span ? { span } : {}) }); return b }
  const lossOf = (b: Board) => of(b, 'viaInPad')[0].spots![0].value!
  ok(lossOf(blind()) / lossOf(blind(['F.Cu', 'In1.Cu'])) > 4 && !hit(blind(['In1.Cu', 'In2.Cu']), 'viaInPad'), `Sackloch im Pad nimmt nur Lot für seine Tiefe auf (${lossOf(blind()).toFixed(2)} gegen ${lossOf(blind(['F.Cu', 'In1.Cu'])).toFixed(2)})`)
  // Sackloch unter dem Schraubenkopf: nur dort gemeldet, wo sein Kupfer liegt
  const screw = (more: object) => { const b = G(base()); b.footprints.push(fp('H1', 'MountingHole:MountingHole_3.2mm_M3', { x: 20, y: 20 }, [pad('', 0, 0, 3.2, 3.2, 0, { type: 'np_thru', shape: 'circle', drill: { d: 3.2 }, layers: ['F.Mask', 'B.Mask'] })])); b.vias.push({ at: { x: 22.3, y: 20 }, d: 0.4, drill: 0.2, net: 1, ...more }); return of(b, 'screw').flatMap(i => i.state === 'finding' ? i.spots!.map(s => s.layer) : []).join() }
  ok(screw({}) === 'F.Cu,B.Cu' && screw({ span: ['F.Cu', 'In1.Cu'] }) === 'F.Cu' && screw({ span: ['In1.Cu', 'In2.Cu'] }) === '' && screw({ bare: ['B.Cu'] }) === 'F.Cu', 'Via unter dem Schraubenkopf zählt nur auf Lagen mit Restring')
  // Pads an der Kante, ohne V-Nut und an der V-Nut
  const rim = (x: number, more: Partial<Footprint> = {}) => { const b = base(); b.footprints.push(R0402('R1', o.minX + x, 20, 1, 2, more)); return b }
  ok(hit(rim(0.9), 'edgeCopper', 'warn', 'pad') && hit(rim(0.9, { dnp: true }), 'edgeCopper', 'warn', 'pad') && state(rim(2), 'edgeCopper') === 'ok', 'Pad 0,125 mm neben der Kante gemeldet, auch bei nicht bestücktem Teil')
  const vcut = (f: Partial<Footprint>, lib = 'x:R') => { const b = base(80, 80), q = b.bbox, m = (q.minX + q.maxX) / 2; b.graphics.push(line('Cmts.User', m, q.minY, m, q.maxY, 0.1)); b.texts.push({ layer: 'Cmts.User', text: 'V-CUT', at: { x: m, y: q.minY - 2 }, rot: 0, size: 1, thickness: 0.15, mirror: false }); b.footprints.push(fp('X1', lib, { x: m + 0.7, y: 20 }, [pad('1', 0, 0, 1, 1, 1)], f)); return of(b, 'edgeCopper').filter(i => i.key === 'vcut') }
  ok(vcut({ dnp: true })[0]?.spots!.length === 1 && vcut({ role: 'fiducial' }).length === 1, 'V-Nut: Pads von nicht bestückten Teilen und Passermarken zählen, jedes Pad einmal')
  // Pastenöffnung mit ungleichen Seiten: Fläche der wirklichen Öffnung, nicht des kleineren Kreises
  const ell = base(); ell.footprints.push(fp('U1', 'x:IC', { x: 20, y: 20 }, [pad('1', 0, 0, 0.26, 0.6, 1, { shape: 'circle' }), pad('2', 1, 0, 0.6, 0.6, 2, { shape: 'circle' })]))
  const outl = padOutline(ell.footprints[0].pads[0]), want = Math.abs(polyArea(outl)) / perimeter(outl) / 0.12
  ok(Math.abs((of(ell, 'paste')[0].spots?.[0].value ?? want) - want) < 1e-6, `ovales Pad mit Form „circle": Verhältnis ${want.toFixed(2)} aus dem wirklichen Umriss`)
  // Nur Schrift im Bestückungsdruck
  const txt = (t: string) => { const b = base(); b.footprints.push(fp('D1', 'LED_SMD:LED_0603_1608Metric', { x: 20, y: 20 }, [pad('1', -0.8, 0, 0.8, 0.95, 1), pad('2', 0.8, 0, 0.8, 0.95, 2)])); b.texts.push({ layer: 'F.SilkS', text: t, at: { x: 18.4, y: 20 }, rot: 0, size: 1, thickness: 0.15, mirror: false }); return b }
  ok(['K', '+', '-', '1'].every(t => state(txt(t), 'polarity') === 'ok') && hit(txt('Version 3'), 'polarity', 'warn', 'none') && state(txt(' '), 'polarity') === 'open', 'reine Schrift ist Bestückungsdruck: „K", „+", „-" oder „1" am Pad reicht, fremder Text nicht')
  const nah = txt('R7'); nah.footprints.push(R0402('R7', 30, 20))
  ok(hit(nah, 'polarity', 'warn', 'none') && ['PIN1', 'KATHODE'].every(t => state(txt(t), 'polarity') === 'ok'), 'Bezeichner des Nachbarn als freier Text ist kein Polungszeichen, ausgeschriebenes „PIN1" oder „KATHODE" schon')
  const klein = txt('r7 '), innen = txt('Version 3'); klein.footprints.push(R0402('R7', 30, 20)); innen.footprints[0].texts.push({ layer: 'F.SilkS', text: 'd1', at: { x: 18.4, y: 20 }, rot: 0, size: 1, thickness: 0.15, mirror: false })
  ok(hit(klein, 'polarity', 'warn', 'none') && hit(innen, 'polarity', 'warn', 'none'), 'auch klein geschrieben („r7", „d1") ist ein Bezeichner kein Polungszeichen')
  // Abbrechlöcher: gerade Reihen ja, Lochkranz und Lochfeld nein
  // Beidseits jeder Gruppe ein gefräster Schlitz, wie am Steg eines Nutzens; ohne Schlitz liegen die Löcher mitten auf der Platine
  const bites = (l: { x: number; y: number; d?: number }[][], slit = true) => { const b = base(), pads = l.flat().map(q => pad('', q.x, q.y, q.d ?? 0.6, q.d ?? 0.6, 0, { type: 'np_thru', shape: 'circle', drill: { d: q.d ?? 0.6 }, layers: ['F.Mask', 'B.Mask'] })); b.footprints.push(fp('', 'x:LOCH', { x: 0, y: 0 }, pads)); if (slit) for (const g of l) { const xs = g.map(q => q.x), y0 = Math.min(...g.map(q => q.y)) - 0.5, x0 = Math.min(...xs) - 0.6, x1 = Math.max(...xs) + 0.6; b.outline.push(rect(x0 - 3, y0, x0, y0 + 2), rect(x1, y0, x1 + 3, y0 + 2)) } return b }
  const row = (y: number, d2 = 0.6) => [0, 1, 2, 3, 4].map(i => ({ x: 20 + i, y, d: i === 2 ? d2 : 0.6 })), ring = (x: number) => [...Array(8)].map((_, i) => ({ x: x + 1.2 * Math.cos(i * Math.PI / 4), y: 20 + 1.2 * Math.sin(i * Math.PI / 4) })), field = (x: number) => [...Array(16)].map((_, i) => ({ x: x + i % 4, y: 40 + (i >> 2) }))
  const isPanel = (b: Board) => !of(b, 'panel').some(i => i.na)
  ok(isPanel(bites([row(20), row(40)])) && isPanel(bites([[...row(20), ...row(21.2)], row(40)])) && !isPanel(bites([ring(20), ring(40)])) && !isPanel(bites([field(20), field(40)])) && !isPanel(bites([[...row(20), ...row(21)], [...row(40), ...row(41)]])), 'Lochreihen (auch doppelte) sind Abbrechstege, Lochkränze und Lochfelder nicht')
  const two = (x: number, py: number, shift = 0) => [...Array(8)].map((_, i) => ({ x: x + i % 4 + (i >> 2) * shift, y: 30 + (i >> 2) * py }))
  ok(!isPanel(bites([two(20, 1.2), two(40, 1.2)], false)) && !isPanel(bites([two(20, 0.87, 0.5), two(40, 0.87, 0.5)], false)) && !isPanel(bites([row(20), row(40)], false)), 'dieselben Reihen mitten auf der Platine, ohne Fräskante daneben, sind Lochfelder')
  ok(/mit 1 mm \(empfohlen/.test(of(bites([row(20, 1), row(40)]), 'panel').map(i => i.text).join()) && /nur 0,1 mm Steg/.test(of(bites([row(20, 1).map(q => ({ ...q, x: 20 + (q.x - 20) * 0.9 })), row(40)]), 'panel').map(i => i.text).join()), 'ungleiche Löcher einer Reihe: größtes genannt, Steg zwischen den Rändern gemessen')
}

console.log('Zeit')
{
  const b = base(200, 200)
  for (let i = 0; i < 400; i++) b.footprints.push(R0402('R' + i, b.bbox.minX + 10 + (i % 20) * 9, b.bbox.minY + 10 + Math.floor(i / 20) * 9))
  b.zones.push(zone(1, rect(b.bbox.minX + 1, b.bbox.minY + 1, b.bbox.maxX - 1, b.bbox.maxY - 1)))
  runDfm(b); const r = runDfm(b)
  ok(r.ms < 1000, `400 Teile in ${r.ms.toFixed(0)} ms (unter 1 s)`)
}

console.log(failed ? `\n${failed} FEHLER` : '\nalle Prüfungen bestanden')
process.exit(failed ? 1 : 0)
