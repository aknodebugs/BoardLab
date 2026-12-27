// Gehäuse: Was von außen erreichbar sein muss (Buchsen, die weit überstehen, Schalter, Anzeigen, Leisten unten), Schlitze und Schrift
// neben Deckelsäulen, geschätzte Bauhöhen, freie Ausschnitte und beschädigte Einstellungen:  npx tsx tests/gehaeuseBedienung.ts
import './fixtures/heim'
import { exportCaseStep } from '../src/core/case/export'
import { computeCase, type CaseResult } from '../src/core/case/studio'
import { defaultCase, normalizeCase, type CaseSettings } from '../src/core/case/types'
import { importBoard } from '../src/core/importBoard'
import type { Board } from '../src/core/model'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : '  FEHLER  '}${m}`); if (!c) failed++ }
type P = [number, number]
type Pad = { x: number; y: number; w?: number; h?: number; drill?: number }
/** Bauteil mit Körperrechteck [x0, y0, x1, y1] auf der Fab-Lage */
const part = (ref: string, lib: string, x: number, y: number, rot: number, body: [number, number, number, number], pads: Pad[], side: 'F' | 'B' = 'F') => `(footprint "${lib}" (layer "${side}.Cu") (at ${x} ${y} ${rot}) (property "Reference" "${ref}") (property "Value" "X") (attr ${pads.some(p => p.drill) ? 'through_hole' : 'smd'})
  (fp_rect (start ${body[0]} ${body[1]}) (end ${body[2]} ${body[3]}) (stroke (width 0.1) (type default)) (fill none) (layer "${side}.Fab")) (fp_rect (start ${body[0]} ${body[1]}) (end ${body[2]} ${body[3]}) (stroke (width 0.05) (type default)) (fill none) (layer "${side}.CrtYd"))
  ${pads.map((p, i) => `(pad "${i + 1}" ${p.drill ? 'thru_hole' : 'smd'} rect (at ${p.x} ${p.y} ${rot}) (size ${p.w ?? 1.7} ${p.h ?? 1.7}) ${p.drill ? `(drill ${p.drill}) (layers "*.Cu" "*.Mask")` : `(layers "${side}.Cu" "${side}.Mask")`} (net ${i % 2 + 1} "${i % 2 ? 'GND' : 'A'}"))`).join('\n')})`
const board = (w: number, h: number, fps: string[]): Board => { const l: P[] = [[0, 0], [w, 0], [w, h], [0, h]]; return importBoard('bedienung.kicad_pcb', new TextEncoder().encode(`(kicad_pcb (version 20221018) (generator test) (general (thickness 1.6)) (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (44 "Edge.Cuts" user))
  (net 0 "") (net 1 "A") (net 2 "GND")
  ${fps.join('\n')}
  ${l.map((a, i) => { const b = l[(i + 1) % 4]; return `(gr_line (start ${a[0]} ${a[1]}) (end ${b[0]} ${b[1]}) (stroke (width 0.1) (type default)) (layer "Edge.Cuts"))` }).join('')})`)) as Board }
const row = (n: number, x = 0): Pad[] => Array.from({ length: n }, (_, i) => ({ x, y: i * 2.54, drill: 1 }))
const res = part('R1', 'Resistor_SMD:R_0603_1608Metric', 20, 20, 0, [-0.8, -0.4, 0.8, 0.4], [{ x: -0.8, y: 0, w: 0.8, h: 0.9 }, { x: 0.8, y: 0, w: 0.8, h: 0.9 }])
const run = (b: Board, p: Partial<CaseSettings> = {}) => computeCase(b, { ...defaultCase(), ...p })
const inside = (r: Pick<CaseResult, 'parts'>, x: number, y: number, z: number) => r.parts.some(({ mesh: { position: p, index: ix } }) => {
  let n = 0
  for (let i = 0; i < ix.length; i += 3) {
    const [a, b, e] = [3 * ix[i], 3 * ix[i + 1], 3 * ix[i + 2]]
    if (p[a] > x && p[b] > x && p[e] > x || p[a] < x && p[b] < x && p[e] < x || p[a + 1] > y && p[b + 1] > y && p[e + 1] > y || p[a + 1] < y && p[b + 1] < y && p[e + 1] < y) continue
    const d = (p[b] - p[a]) * (p[e + 1] - p[a + 1]) - (p[e] - p[a]) * (p[b + 1] - p[a + 1]); if (Math.abs(d) < 1e-12) continue
    const u = ((x - p[a]) * (p[e + 1] - p[a + 1]) - (p[e] - p[a]) * (y - p[a + 1])) / d, v = ((p[b] - p[a]) * (y - p[a + 1]) - (x - p[a]) * (p[b + 1] - p[a + 1])) / d
    if (u >= 0 && v >= 0 && u + v <= 1 && p[a + 2] + u * (p[b + 2] - p[a + 2]) + v * (p[e + 2] - p[a + 2]) > z) n++
  }
  return n % 2 === 1
})
/** Weg von (x0) nach (x1) auf Höhe z ohne Kunststoff */
const free = (r: CaseResult, x0: number, x1: number, y: number, z: number) => { for (let x = x0; x <= x1; x += 0.2) if (inside(r, x + 1e-4, y + 1e-4, z)) return false; return true }
const not = (r: CaseResult, id: string) => r.checks.filter(c => c.id === id && c.level !== 'ok')
const errors = (r: CaseResult) => r.checks.filter(c => c.level === 'error').map(c => `${c.title}: ${c.detail}`)
const op = (r: CaseResult, ref: string) => r.openings.filter(o => o.ref === ref)
const tell = (l: { detail: string }[]) => l.map(c => c.detail).join(' | ')

console.log('Buchsen, die weit über den Rand ragen')
for (const [over, p] of [[3.5, {}], [6.5, {}], [9.5, {}], [11.5, {}], [9.5, { clearance: 0.3 }], [11.5, { lid: 'snap' }]] as [number, Partial<CaseSettings>][]) {
  const b = board(60, 40, [part('J1', 'Connector_Coaxial:SMA_EdgeMount', 57.5, 20, 0, [-2.5, -3.2, 2.5 + over, 3.2], [{ x: 0, y: 0, w: 4, h: 1.5 }, { x: 0, y: -4.25, w: 4, h: 1.5 }, { x: 0, y: 4.25, w: 4, h: 1.5 }]), res]), r = await run(b, p)
  ok(!errors(r).length && r.parts.every(q => q.status === 'NoError' && q.volume > 0) && free(r, 59, 66, -20, 1.7), `${String(over).replace('.', ',')} mm Überstand ${JSON.stringify(p)}: Öffnung geht ganz durch ${errors(r).join(' | ')}`)
}

console.log('Schalter, Leisten und Anzeigen')
{
  const slide = part('SW1', 'Button_Switch_THT:SW_Slide_DPDT_Angled', 40, 44, 0, [-6, -2, 6, 6], row(3).map(p => ({ ...p, x: p.y - 2.54, y: 0 })))
  let r = await run(board(80, 48, [slide, res])); const s = op(r, 'SW1')[0]
  ok(s?.kind === 'side' && s.on && Math.abs(s.n!.y + 1) < 1e-6 && !r.parts.some(p => /Tastenkappe/.test(p.name)) && !errors(r).length, `liegender Schiebeschalter am Rand: Öffnung in der Wand, keine Kappe ${errors(r).join(' | ')}`)
  r = await run(board(80, 60, [part('SW1', 'Button_Switch_THT:SW_Slide_DPDT_Angled', 40, 30, 0, [-6, -2, 6, 6], row(3).map(p => ({ ...p, x: p.y - 2.54, y: 0 }))), res]))
  ok(!op(r, 'SW1').length && not(r, 'enclosed').some(c => /SW1.*Seite bedient/.test(c.detail)), 'derselbe Schalter mitten auf der Platine: Hinweis statt Kappe: ' + tell(not(r, 'enclosed')))
  r = await run(board(80, 48, [part('SW2', 'Button_Switch_SMD:SW_DIP_SPSTx04_Slide', 40, 24, 0, [-5, -3, 5, 3], Array.from({ length: 8 }, (_, i) => ({ x: (i % 4) * 2.54 - 3.81, y: i < 4 ? -4 : 4, w: 1, h: 2 }))), part('SW3', 'Button_Switch_SMD:SW_Push_1P1T_6x6mm', 60, 24, 0, [-3, -3, 3, 3], [{ x: -4, y: 0, w: 1.5, h: 1.5 }, { x: 4, y: 0, w: 1.5, h: 1.5 }]), res]))
  const dip = op(r, 'SW2')[0]
  ok(dip?.kind === 'top' && !dip.d && dip.hl! >= 5 && dip.hw! >= 3 && !dip.mode && r.parts.filter(p => /Tastenkappe/.test(p.name)).map(p => p.name).join() === 'Tastenkappe SW3' && !inside(r, 40.01, -24.01, r.levels.zTop - 0.5), 'DIP-Schalter: Ausschnitt in Körpergröße, nur der Taster bekommt eine Kappe')

  // Hebel seitlich, gegenüber den Kontakten: MSK12C02 mit drei Kontakten und vier Haltelaschen
  const msk = (rot: number, y: number) => part('SW1', 'Schalter:SW-SMD_MSK12C02', 40, y, rot, [-3.3, -0.9, 3.3, 1.95], []).replace(/\)$/, [[-2.25, -1.7, 1], [0.75, -1.7, 2], [2.25, -1.7, 3], [-3.6, -0.6, 4], [-3.6, 1.7, 4], [3.6, 1.7, 4], [3.6, -0.6, 4]].map(([x, v, n]) => `(pad "${n}" smd rect (at ${x} ${v} ${rot}) (size 0.8 0.8) (layers "F.Cu") (net ${n % 2 + 1} "${n % 2 ? 'GND' : 'A'}"))`).join('') + ')')
  const aus = await run(board(80, 48, [msk(0, 45.5), res])), ein = await run(board(80, 48, [msk(180, 45.5), res]))
  ok(op(aus, 'SW1')[0]?.on === true && Math.abs(op(aus, 'SW1')[0].n!.y + 1) < 1e-6 && op(ein, 'SW1')[0]?.on !== true, 'Hebel nach außen: Öffnung an, Hebel nach innen: nur vorgeschlagen')
  const angled = (y: number) => part('J1', 'Connector_PinHeader_2.54mm:PinHeader_1x04_P2.54mm_Horizontal', 76.5, y, 0, [1.5, -1.27, 10, 8.89], row(4))
  r = await run(board(80, 48, [angled(18), res])); const h = op(r, 'J1')[0]
  ok(h?.kind === 'side' && h.on && !errors(r).length && free(r, 79, 86, -21.8, 1.2), `abgewinkelte Stiftleiste an der Kante: Öffnung in der Wand ${errors(r).join(' | ')}`)

  const below = part('J2', 'Connector_PinSocket_2.54mm:PinSocket_1x06_P2.54mm_Vertical', 40, 17, 0, [-1.27, -1.27, 1.27, 13.97], row(6), 'B'), bb = board(80, 48, [below, res])
  r = await run(bb); ok(op(r, 'J2')[0]?.kind === 'bottom' && !op(r, 'J2')[0].on && not(r, 'enclosed').some(c => /J2.*Unterseite/.test(c.detail)) && inside(r, 40.01, -23.01, r.levels.z0 + 1), 'Buchsenleiste unten: Hinweis, Boden zu')
  r = await run(bb, { openings: { J2: { on: true } } }); ok(!inside(r, 40.01, -23.01, r.levels.z0 + 1) && !not(r, 'enclosed').length && !errors(r).length, `eingeschaltet: Öffnung im Boden ${errors(r).join(' | ')}`)

  const oled = board(80, 48, [part('DS1', 'Display:OLED_128x64_Modul', 40, 12, 0, [-13, -2, 13, 25], [0, 1, 2, 3].map(i => ({ x: i * 2.54 - 3.81, y: 0, drill: 1 }))), res])
  r = await run(oled); const w = op(r, 'DS1')[0]
  ok(w?.what === 'window' && w.on && w.hl! >= 13 && !inside(r, 40.01, -24.01, r.levels.zTop - 0.5) && !w.marks && !errors(r).length, `Anzeige: Fenster im Deckel ${errors(r).join(' | ')}`)
  r = await run(oled, { openings: { DS1: { on: false } } }); ok(inside(r, 40.01, -24.01, r.levels.zTop - 0.5), 'Fenster lässt sich abschalten')
}

console.log('USB-C bei dicker Wand')
{
  const b = board(80, 50, [part('J1', 'Connector_USB:USB_C_Receptacle_HRO_TYPE-C-31-M-12', 40, 46.35, 0, [-4.47, -3.65, 4.47, 3.65], [{ x: -3.25, y: -4.045, w: 0.6, h: 1.45 }, { x: -2.45, y: -4.045, w: 0.6, h: 1.45 }, { x: 2.45, y: -4.045, w: 0.6, h: 1.45 }, { x: 3.25, y: -4.045, w: 0.6, h: 1.45 }]), res])
  for (const wall of [2.25, 2.7, 3.6, 4.5]) { const r = await run(b, { wall }); ok((op(r, 'J1')[0].gap ?? 9) <= 1 && !not(r, 'access').length && !errors(r).length, `Wand ${String(wall).replace('.', ',')} mm: Rest zwischen Buchse und Stecker ${op(r, 'J1')[0].gap?.toFixed(2)} mm ${errors(r).join(' | ')}`) }
  const r = await run(b, { wall: 3.6, pockets: false }); ok(not(r, 'access').some(c => /rastet womöglich nicht ein.*Taschen/.test(c.detail)), 'ohne Taschen gewarnt: ' + tell(not(r, 'access')))
}

console.log('Schlitze und Schrift vor Deckelsäulen')
{
  const b = board(50, 35, [part('C1', 'Capacitor_THT:CP_Radial_D8.0mm_H20.0mm_P3.50mm', 20, 15, 0, [-2.25, -4, 5.75, 4], [{ x: 0, y: 0, drill: 0.8 }, { x: 3.5, y: 0, drill: 0.8 }]), res])
  const vent = (u: number) => ({ ventsOn: true, vents: [{ id: 'v', face: 'left' as const, u, v: 4, n: 3, w: 1.6, l: 10, pitch: 3.6, along: 'u' as const }] }), area = (r: CaseResult) => (r.ventOpen.v ?? []).reduce((a, q) => a + q.area, 0)
  const mid = await run(b, vent(0)), side = await run(b, vent(13))
  // Gegenprobe: Strahlen von innen durch die Wand nach außen, auch durch das, was davor steht
  const rays = (r: CaseResult, u: number) => { const f = r.faces.left; let n = 0; for (let y = -5.75; y < 6; y += 0.5) for (let z = -4.875; z < 5; z += 0.25) if (free(r, f.o[0] - 6, f.o[0] + 2.4, f.o[1] - u - y, f.o[2] + 4 + z)) n += 0.125; return n }
  ok(Math.abs(area(mid) - rays(mid, 0)) < 0.08 * area(mid) && !not(mid, 'vents').length, `Schlitze in der Mitte: ${area(mid).toFixed(1)} mm² offen, Strahlen ${rays(mid, 0).toFixed(1)}`)
  ok(area(side) < 0.75 * area(mid) && Math.abs(area(side) - rays(side, 13)) < 0.1 * area(mid) && not(side, 'vents').some(c => /führen nach außen/.test(c.detail)), `an der Säule: ${area(side).toFixed(1)} mm², Strahlen ${rays(side, 13).toFixed(1)}: ${tell(not(side, 'vents'))}`)
  for (const mode of ['engraved', 'raised'] as const) {
    const r = await run(b, { texts: [{ id: 't', text: 'PUMPE', face: 'left', u: 8, v: 5, size: 5, rot: 0, depth: 0.6, mode, separate: mode === 'engraved' }] }); let step = 'ok'; try { exportCaseStep(r.parts, 't') } catch (e) { step = (e as Error).message }
    ok(not(r, 'text').some(c => /Deckelsäule/.test(c.detail)) && step === 'ok' && !errors(r).length, `Schrift ${mode} halb hinter der Säule: gemeldet, STEP ${step}: ${tell(not(r, 'text'))}`)
  }
}

console.log('Bauhöhen')
{
  const b = board(60, 40, [part('U1', 'Eigene:Sensor_Modul', 30, 20, 0, [-6, -3, 6, 3], [0, 1, 2, 3].map(i => ({ x: i * 2.54 - 3.81, y: 0, drill: 1 }))), res]); let r = await run(b)
  const est = r.boxes.find(x => x.ref === 'U1')!
  ok(!!est.est && not(r, 'heights').some(c => /U1/.test(c.detail) && c.refs?.includes('U1')), 'geschätztes höchstes Bauteil wird genannt: ' + tell(not(r, 'heights')))
  r = await run(b, { heights: { U1: 15.5 } }); ok(!not(r, 'heights').length && r.levels.topParts === 15.5 && r.levels.lidInner >= 17.5, 'eigene Höhe 15,5 mm gilt, Deckel sitzt darüber')
  const dht = await run(board(60, 40, [part('U1', 'Sensor:Aosong_DHT11_5.5x12.0_P2.54mm', 30, 20, 0, [-2.8, -2.2, 2.8, 9.8], row(4)), res]))
  ok(dht.levels.topParts === 15.5 && !not(dht, 'heights').length, 'DHT11: 15,5 mm aus der Baureihe')
}

console.log('Außenmaß, freie Ausschnitte, beschädigte Einstellungen')
{
  const b = board(80, 50, [res]); let r = await run(b, { tabs: { on: true, width: 14, hole: 4.5 }, din: { on: true } })
  const span = (k: number) => { let a = Infinity, e = -Infinity; for (const { mesh: { position: p } } of r.parts) for (let i = k; i < p.length; i += 3) { a = Math.min(a, p[i]); e = Math.max(e, p[i]) } return e - a }
  ok(Math.abs(r.full.w - span(0)) < 0.05 && Math.abs(r.full.d - span(1)) < 0.05 && Math.abs(r.full.h - span(2)) < 0.05 && r.full.w > r.size.w + 20 && r.full.h > r.size.h, `mit Laschen und Clip ${r.full.w.toFixed(1)} × ${r.full.d.toFixed(1)} × ${r.full.h.toFixed(1)} mm, Körper ${r.size.w.toFixed(1)} mm breit`)
  r = await run(b, { cuts: [{ id: 'a', face: 'top', u: 10, v: 0, shape: 'rect', w: 20, h: 10 }, { id: 'b', face: 'front', u: 0, v: 0, shape: 'circle', w: 5, h: 5 }] })
  ok(!errors(r).length && !not(r, 'cuts').length && !inside(r, 50.01, -25.01, r.levels.zTop - 0.5) && inside(r, 25.01, -25.01, r.levels.zTop - 0.5), `freie Ausschnitte in Deckel und Wand ${errors(r).join(' | ')}`)
  r = await run(b, { cuts: [{ id: 'a', face: 'top', u: 40, v: 0, shape: 'rect', w: 30, h: 10 }] }); ok(not(r, 'cuts').some(c => c.level === 'error'), 'Ausschnitt über die Kante: ' + tell(not(r, 'cuts')))
  const text = { id: 'a', text: 'x', u: 0, v: 0, size: 5, depth: 1, rot: 0, mode: 'engraved', separate: false }, fan = { on: true, size: 30 }
  const bad = normalizeCase({ ...defaultCase(), texts: [{ ...text, face: 'oben' }, { ...text, face: 'top' }], vents: [{ id: 'v', face: 'nix', u: 0, v: 0, n: 3, w: 2, l: 10, pitch: 4 }], cuts: [{ id: 'c', face: 'x', u: 0, v: 0, w: 5, h: 5 }, 7], fan: { ...fan, face: 'toString', u: 0, v: 0 }, tabs: { on: true, width: 1e6, hole: -20 }, feet: { on: true, inset: -50 }, heights: { U1: 'hoch', U2: -3, U3: 4 }, openings: { J1: { clearance: -50 } } })
  ok(bad.texts.length === 1 && !bad.vents.length && !bad.cuts.length && !bad.fan && bad.tabs.hole === 1 && bad.tabs.width === 100 && bad.feet.inset === 0 && JSON.stringify(bad.heights) === '{"U3":4}' && bad.openings.J1.clearance === -1, 'Unbrauchbares fällt weg, Zahlen bleiben in Grenzen')
  const half = normalizeCase({ ...defaultCase(), fan: { ...fan, face: 'back' } }); ok(half.fan?.u === 0 && half.fan.v === 0, 'Lüfter ohne Lage sitzt in der Mitte')
  r = await run(b, bad); ok(r.parts.every(p => p.status === 'NoError' && p.volume > 0), 'und das Gehäuse lässt sich bauen')
}

console.log(failed ? `\n${failed} FEHLER` : '\nBedienung am Gehäuse: alles in Ordnung')
process.exit(failed ? 1 : 0)
