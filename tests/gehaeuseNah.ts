// Gehäuse, enge Stellen: Stecker an gebogener Wand, dicht nebeneinander und in inneren Ecken; dazu Prüfungen, die Verschlossenes
// und fremde Löcher erkennen, Scheiben für große Löcher, offene Schlitzfläche für die Wärme.
//   npx tsx tests/gehaeuseNah.ts
import './fixtures/heim'
import type { Manifold } from 'manifold-3d'
import { buildCase, toMesh, type CaseBuild } from '../src/core/case/build'
import { checkCase } from '../src/core/case/checks'
import { ventOpenings } from '../src/core/case/heat'
import { loadManifold } from '../src/core/case/manifold'
import { computeCase } from '../src/core/case/studio'
import { SCREWS } from '../src/core/case/tables'
import { defaultCase, normalizeCase, type CaseSettings } from '../src/core/case/types'
import type { Board } from '../src/core/model'
import { USB, brett, klemme, kreis, loch, platine, rect, vier, type P, type Part } from './fixtures/gehaeusePlatinen'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : '  FEHLER  '}${m}`); if (!c) failed++ }
const S = (s: Partial<CaseSettings> = {}) => normalizeCase({ ...defaultCase(), ...s })
const errs = async (b: Board, s: Partial<CaseSettings> = {}) => (await computeCase(b, S(s))).checks.filter(c => c.level === 'error').map(c => c.detail)
const row = async (title: string, list: [string, Board, Partial<CaseSettings>?][]) => { const bad: string[] = []; for (const [n, b, s] of list) { const e = await errs(b, s); if (e.length) bad.push(`${n}: ${e[0]}`) } ok(!bad.length, `${title} (${list.length} Fälle)${bad.length ? ` – ${bad.length} gesperrt: ${bad.slice(0, 3).join(' | ').slice(0, 500)}` : ''}`) }

console.log('Enge Stellen')
const round = (d: number, over: number): Board => platine('rund', kreis(d / 2), [{ fp: USB, ref: 'J1', at: [d / 2, d - 3.65 + over] }])
await row('runde Platine, USB bündig und überstehend', [36, 50, 80, 120].flatMap(d => [0, 0.5].map((o): [string, Board] => [`Ø ${d}, ${o}`, round(d, o)])))
await row('runde Platine, Trennfuge 3', [36, 50, 80].map((d): [string, Board, Partial<CaseSettings>] => [`Ø ${d}`, round(d, 0), { split: 3 }]))
const two = (fp: string, y: number, d: number): Board => platine('zwei', rect(80, 40), [...vier(80, 40), { fp, ref: 'J1', at: [30, y] }, { fp, ref: 'J2', at: [30 + d, y] }])
await row('zwei Klemmen nebeneinander', [10.6, 11.2, 11.5, 12, 13].flatMap(d => [0, 1].flatMap(o => (['screw', 'snap'] as const).map((lid): [string, Board, Partial<CaseSettings>] => [`${d}, ${o}, ${lid}`, two(klemme(2), 35.4 + o, d), { lid }]))))
await row('zwei USB-Buchsen nebeneinander', [9.6, 11, 12.9, 13.6, 14.2, 15, 16].flatMap(d => [0, 1].map((o): [string, Board] => [`${d}, ${o}`, two(USB, 36.35 + o, d)])))
const TF: P[] = [[0, 0], [90, 0], [90, 25], [62, 25], [62, 65], [28, 65], [28, 25], [0, 25]]
const tee = (x: number) => platine('t', TF, [loch('H1', 4, 4), loch('H2', 86, 4), loch('H3', 45, 60), { fp: USB, ref: 'J2', at: [x, 21.35] }])
await row('T-Form, Stecker in der inneren Ecke', [17, 19, 20, 21].flatMap(x => [{}, { lid: 'snap' as const, wall: 3.15, clearance: 0.3 }, ...(x < 21 ? [{ split: 3 }] : [])].map((s): [string, Board, Partial<CaseSettings>] => [`${x}, ${JSON.stringify(s)}`, tee(x), s])))
await row('Trennfuge dicht über Stecker und Tasche', [3, 4, 4.8, 5.2, 6, 6.5].map((split): [string, Board, Partial<CaseSettings>] => [`${split}`, brett([{ fp: USB, ref: 'J1', at: [30, 37] }]), { split, airTop: 6 }]))
{
  const r = await computeCase(tee(20.6), S({ lid: 'snap', wall: 3.15, clearance: 0.3 })), o = r.openings.find(x => x.ref === 'J2')!
  ok(!o.pocket && r.checks.some(c => c.level === 'warn' && /Steckertasche weggelassen bei J2/.test(c.detail)), 'Tasche fällt weg, wo sie die Nachbarwand anschneidet, und der Hinweis nennt den Stecker')
  const thin = await errs(brett(), { wall: 1.3 }); ok(thin.some(t => /Abhilfe: dickere Wand/.test(t)), 'bleibt eine Sperre, nennt sie den Ausweg')
  const flush = await computeCase(brett([{ fp: USB, ref: 'J1', at: [30, 36.35] }]), S()), p = flush.openings[0].pocket!
  ok(p.w <= 12.86 && p.h <= 7.01 && p.w >= 12.35 && p.h >= 6.5, `USB-Tasche ${p.w} × ${p.h} mm`)
}

console.log('Beschädigte Körper')
const w = await loadManifold(), M = w.Manifold
{
  const b = brett([{ fp: USB, ref: 'J1', at: [30, 36.35] }, { fp: 'LED_0603_1608Metric', ref: 'D1', at: [12, 20] }]), c = await buildCase(w, b, S({ lid: 'snap' })), L = c.derived.levels, n = c.snaps[0], d = c.domes[0]
  const found = (o: { base?: Manifold; lid?: Manifold }, id: string) => { const solids = { ...c.solids, ...o }, x: CaseBuild = { ...c, solids, parts: c.parts.map((p, i) => i > 1 ? p : { ...p, mesh: toMesh(i ? solids.lid : solids.base) }) }; return checkCase(x, b).some(q => q.level === 'error' && q.id === id) }
  const box = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) => M.cube([x1 - x0, y1 - y0, z1 - z0]).translate([x0, y0, z0])
  ok(!checkCase(c, b).some(q => q.level === 'error'), 'unbeschädigt: kein Fehler')
  ok(found({ base: c.solids.base.add(M.cube([1.8, 8.8, 4.8]).translate([n.t + 0.16, -4.4, -5]).transform(n.m)) }, 'snap'), 'Fenster des Hakens zugesetzt')
  ok(found({ lid: c.solids.lid.add(box(24, -42.4, 0.2, 36, -41.6, 5)) }, 'free'), 'Steckeröffnung zugemauert')
  ok(found({ lid: c.solids.lid.add(M.cylinder(1, 3, 3).translate([12, -20, L.lidInner + 0.4])) }, 'free'), 'Lichtloch zugemauert')
  ok(found({ base: c.solids.base.add(M.cylinder(5, 2.5, 2.5).translate([d.at.x, d.at.y, d.z1 - 5])) }, 'seat'), 'Bohrung im Platinendom gefüllt')
  ok(found({ base: c.solids.base.subtract(box(30, -25, -30, 35, -20, L.floorTop)) }, 'plates'), 'fremdes Loch im Boden')
  ok(found({ lid: c.solids.lid.subtract(box(30, -25, L.lidInner, 35, -20, 60)) }, 'plates'), 'fremdes Loch im Deckel')
  await row('gewollte Löcher sperren nicht', [['Schlitze, Clip, Lüfter, Schrift', brett([{ fp: 'LED_0603_1608Metric', ref: 'D1', at: [12, 20] }, { fp: 'LED_0603_1608Metric', ref: 'D2', at: [12, 23.2] }, { fp: 'SW_SPST_TL3342', ref: 'SW1', at: [45, 20] }], 90, 60), { airTop: 14, din: { on: true }, ventsOn: true, vents: [{ id: 'a', face: 'top', u: 25, v: -12, n: 4, w: 2, l: 25, pitch: 4, along: 'u' }, { id: 'b', face: 'bottom', u: 20, v: 0, n: 4, w: 2, l: 20, pitch: 4, along: 'v' }], fan: { on: true, size: 30, face: 'top', u: 5, v: 8 }, texts: [{ id: 't', text: 'AB', face: 'bottom', u: -25, v: 12, size: 6, rot: 90, depth: 1, mode: 'engraved', separate: false }] }]])
}

console.log('Kleineres')
for (const drill of [4.6, 5.3, 6, 6.4, 8]) {
  const b = platine('m', rect(80, 60), vier(80, 60, 9)); for (const g of b.footprints) for (const p of g.pads) { p.drill!.d = drill; p.size = { x: drill, y: drill } }
  const c = await buildCase(w, b, S()), rim = ((c.derived.washer?.od ?? SCREWS.M3.head) - drill) / 2
  ok(rim >= 0.8 && !checkCase(c, b).some(q => q.level === 'error'), `Loch Ø ${drill}: Kopf oder Scheibe liegt ${rim.toFixed(2)} mm auf`)
}
{
  const r = await computeCase(platine('p', rect(240, 100), vier(240, 100)), S()), t = r.checks.find(c => c.id === 'plate')!
  ok(t.level === 'ok' || /nutzbar/.test(t.detail), `Druckplatte: ${t.detail}`)
  const b = brett([], 60, 40)
  for (const [face, v, along] of [['left', 0, 'u'], ['left', 0, 'v'], ['left', -5, 'u'], ['bottom', 0, 'u']] as const) {
    const s = S({ airTop: 10, vents: [{ id: 'v', face, u: face === 'bottom' ? 16 : 0, v, n: 5, w: 1.6, l: 24, pitch: 3.4, along }] }), on = await buildCase(w, b, { ...s, ventsOn: true }), off = await buildCase(w, b, { ...s, ventsOn: false })
    // offene Fläche am Körper: Blick quer durch die Wand bis 1,3 mm dahinter, dort dürfen auch Boden und Deckel nicht stehen
    const f = on.faces[face].o, turn = (c: CaseBuild) => { const a = c.solids.base.add(c.solids.lid); return face === 'left' ? a.trimByPlane([-1, 0, 0], -(f[0] + s.wall + 1.3)).rotate([0, 90, 0]).project().area() : a.trimByPlane([0, 0, -1], -(f[2] + s.floor)).project().area() }
    const real = turn(off) - turn(on), told = ventOpenings(on.s.vents, on.faces, [0, 0, 1], undefined, on.ventOpen).reduce((a, o) => a + o.area, 0), full = ventOpenings(on.s.vents, on.faces).reduce((a, o) => a + o.area, 0)
    ok(Math.abs(real - told) < 0.06 * full + 1, `Schlitze ${face}, ${v}, ${along}: Wärme rechnet mit ${told.toFixed(0)} mm², am Körper offen ${real.toFixed(0)}, eingestellt ${full.toFixed(0)}`)
  }
}
console.log(failed ? `\n${failed} Prüfungen fehlgeschlagen` : '\nalles in Ordnung')
process.exit(failed ? 1 : 0)
