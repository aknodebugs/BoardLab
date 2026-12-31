// Abstand aus der Spannung (IPC-2221A Tab. 6-1): gemeldet, auch wenn die eingestellte Regel weniger verlangt.
//   npx tsx tests/voltGap.ts
import { runDrc, type Violation } from '../src/core/drc'
import type { Board } from '../src/core/model'
import { limitCtx } from '../src/core/review/derating'
import { rulesOf } from '../src/core/rules'
import { voltView } from '../src/core/safety/voltGap'
import { gutachten } from '../src/core/quality/gutachten'
import { zufall } from './fixtures/zufall'
import { Bench } from './fixtures/bench'

let failed = 0
const ok = (c: unknown, m: string) => { console.log((c ? '  ok  ' : '  FEHLER  ') + m); if (!c) failed++ }
type Volts = Record<string, [min: number, max: number]>
const set = (b: Board, u: Volts, clearance = 0.1): Board => ({ ...b, rules: { ...rulesOf(b), clearance }, netVolts: Object.fromEntries(Object.entries(u).map(([n, [min, max]]) => [n, { min, nom: (min + max) / 2, max, source: 'nutzer' as const }])) })
const hits = (b: Board, kind = 'volt'): Violation[] => runDrc(b).violations.filter(v => v.kind === kind)
/** Zwei Bahnen A und B nebeneinander im Abstand gap */
const pair = (a: string, b: string, gap: number, layer = 'F.Cu') => { const t = new Bench(80, 60); t.b.copperLayers = ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu']; t.b.thickness = 1.6
  t.part('J1', 'Klemme', 'TB', 10, 20, [['1', '', a, 0, 0, 2, 2], ['2', '', b, 0, 10, 2, 2]]).part('J2', 'Klemme', 'TB', 70, 20, [['1', '', a, 0, 0, 2, 2], ['2', '', b, 0, 10, 2, 2]])
  t.track(a, 0.3, [10, 20], [70, 20]).track(b, 0.3, [10, 30], [20, 20.3 + gap], [60, 20.3 + gap], [70, 30]); for (const x of t.b.tracks) x.layer = layer; return t }
const one = (l: Violation[], sev: string, re: RegExp, m: string) => ok(l.length === 1 && l[0].severity === sev && re.test(l[0].text), `${m}: ${l.map(v => `${v.severity} ${v.text}`).join(' | ') || 'nichts'}`)

console.log('Bahnen')
one(hits(set(pair('HV', 'SIG', 0.15).b, { HV: [380, 400], SIG: [0, 3.3] })), 'error', /0,15 mm.*bis zu 400 V sind 0,8 mm nötig \(IPC-2221 Ausgabe A Tab\. 6-1, Spalte B4 außen unter Schutzlack\)/, '400 V neben 3,3 V, Regel 0,1 mm eingehalten')
one(hits(set(pair('HV', 'SIG', 0.15).b, { HV: [380, 400] })), 'warn', /Spannung von SIG ist nicht bekannt und mit 0 V gerechnet/, 'Nachbar ohne Spannung')
one(hits(set(pair('HV', 'SIG', 0.15, 'In1.Cu').b, { HV: [380, 400], SIG: [0, 3.3] })), 'error', /0,25 mm nötig.*Innenlage/, 'Innenlage')
ok(!hits(set(pair('HV', 'SIG', 0.85).b, { HV: [380, 400], SIG: [0, 3.3] })).length, '0,85 mm genügen')
ok(!hits(set(pair('VP', 'VN', 0.14).b, { VP: [36, 40], VN: [-40, -36] })).length && hits(set(pair('VP', 'VN', 0.12).b, { VP: [36, 40], VN: [-40, -36] }))[0]?.severity === 'error', '±40 V: 80 V brauchen 0,13 mm')
ok(!hits(set(pair('VP', 'V2', 0.1).b, { VP: [350, 400], V2: [350, 400] })).length, 'zwei Netze auf gleicher Höhe')
ok(!hits(set(pair('+24V', 'SIG', 0.1).b, {})).length && !hits(set(pair('A', 'B', 0.1).b, {})).length, '24 V und unbekannte Netze bleiben still')
{
  const b = set(pair('HV', 'SIG', 0.15).b, { HV: [380, 400], SIG: [0, 3.3] }, 0.2), c = hits(b, 'clearance')
  ok(!hits(b).length && c.length > 0 && c.every(v => v.electric && /400 V brauchen 0,8 mm/.test(v.text)), `Regel auch verletzt: eine Meldung mit beidem (${c[0]?.text})`)
}
ok(!hits(set(pair('L', 'N', 0.5).b, {})).length && hits(set(pair('L', 'N', 0.5).b, {}), 'mains').length > 0, 'Netzspannung meldet nur die eigene Prüfung')

console.log('Pads')
const pads = (gap: number, same = false) => { const t = new Bench(80, 60); same ? t.part('Q1', 'Transistor', 'TO-252', 20, 20, [['1', '', 'HV', 0, 0, 1, 1], ['2', '', 'SIG', 1 + gap, 0, 1, 1]]) : t.part('C1', '1n', 'C_0603', 20, 20, [['1', '', 'HV', 0, 0, 1, 1]]).part('C2', '1n', 'C_0603', 21 + gap, 20, [['2', '', 'SIG', 0, 0, 1, 1]]); return t }
one(hits(set(pads(0.3).b, { HV: [80, 90], SIG: [0, 5] })), 'warn', /0,5 mm nötig.*blanke Pads/, 'blanke Pads zweier Teile bei 90 V')
one(hits(set(pads(0.12).b, { HV: [80, 90], SIG: [0, 5] })), 'error', /0,5 mm nötig/, 'auch unter Lack zu wenig')
ok(!hits(set(pads(0.12, true).b, { HV: [80, 90], SIG: [0, 5] })).length, 'Pads desselben Bauteils sind Sache des Gehäuses')
ok(!hits(set(pads(0.12, true).track('HV', 0.5, [20, 20], [20, 40]).track('SIG', 0.5, [21.12, 20], [21.12, 21], [30, 30]).b, { HV: [80, 90], SIG: [0, 5] })).length, '… auch die Bahnen, die dort herausführen')
one(hits(set(pads(0.12, true).track('HV', 0.5, [20, 20], [20, 40]).track('SIG', 0.5, [21.12, 20], [20.6, 30], [20.6, 40]).b, { HV: [80, 90], SIG: [0, 5] })), 'error', /0,1 mm/, 'weiter weg vom Bauteil zählt es wieder')

{
  // Leiter, die am Bauteil beginnen: Die Ausnahme endet kurz hinter den Pads, egal wie die Bahn geteilt ist
  const run = (u: number, gap: number, cuts: number[] = [], w = 0.3) => { const p = 0.3 + gap, t = new Bench(80, 60); for (const [ref, y] of [['J1', 10], ['J2', 50]] as const) t.part(ref, 'Stecker', 'FPC', 20, y, [['1', '', 'HV', 0, 0, 0.3, 1], ['2', '', 'SIG', p, 0, 0.3, 1]])
    const y = [10, ...cuts, 50]; t.track('HV', w, ...y.map((v): [number, number] => [20, v])).track('SIG', w, ...y.map((v): [number, number] => [20 + p, v])); return set(t.b, { HV: [u, u], SIG: [0, 0] }) }
  for (const [u, g] of [[60, 0.11], [100, 0.12], [170, 0.2], [400, 0.3]] as const) one(hits(run(u, g)), 'error', /nötig/, `${u} V, 40 mm am Stück neben der Nachbarbahn, ${g} mm`)
  const R = zufall(7), num = (l: Violation[]) => l.map(v => `${v.severity} ${v.value!.toFixed(2)}`).join()
  let wrong = 0
  for (let i = 0; i < 40; i++) {
    const u = [60, 100, 170, 400][i % 4], g = [0.11, 0.12, 0.2, 0.3][i % 4], cuts = Array.from({ length: Math.floor(R() * 12) }, () => 10 + 40 * R()).sort((a, b) => a - b), w = i % 3 ? 0.3 : 0.25
    if (num(hits(run(u, g, cuts, w))) !== num(hits(run(u, g, [], w)))) wrong++
  }
  ok(!wrong, `40 zufällige Stückelungen: ${wrong} mit anderem Ergebnis`)
  // Schräg auseinanderlaufende Bahnen, jede für sich gestückelt: Das Urteil hängt nur an der Form
  const fan = (dx: number, a: number[], b: number[]) => { const t = new Bench(80, 60).part('J1', 'Stecker', 'FPC', 20, 10, [['1', '', 'HV', 0, 0, 0.3, 1], ['2', '', 'SIG', 0.6, 0, 0.3, 1]]), at = (x0: number, d: number) => (s: number): [number, number] => [x0 + d * s, 10 + 30 * s]
    t.track('HV', 0.3, ...[0, ...a, 1].map(at(20, -dx))).track('SIG', 0.3, ...[0, ...b, 1].map(at(20.6, dx))); return set(t.b, { HV: [400, 400], SIG: [0, 0] }) }
  let odd = 0; const got: string[] = []
  for (let i = 0; i < 40; i++) { const dx = [0, 1, 4, 30][i % 4], cut = () => Array.from({ length: Math.floor(R() * 9) }, () => R()).sort((x, y) => x - y), base = hits(fan(dx, [], []))[0], v = hits(fan(dx, cut(), cut()))[0]; if (i < 4) got.push(base ? base.value!.toFixed(2) : 'still'); if (!base !== !v || base && Math.abs(base.value! - v.value!) > 0.01) odd++ }
  ok(!odd && got[0] === '0.30' && got[3] === 'still', `gespreizte Bahnen (${got.join(', ')}): ${odd} mit anderem Ergebnis`)
  const zone = new Bench(80, 60).part('U1', 'X', 'SOIC', 20, 20, [['1', '', 'HV', 0, 0, 0.6, 1], ['2', '', 'SIG', 0.8, 0, 0.6, 1]]).track('SIG', 0.3, [20.8, 20], [20.8, 40]).area('HV', 'F.Cu', [10, 19.6], [20.3, 19.6], [20.3, 21], [20.5, 21.2], [20.5, 40], [10, 40])
  one(hits(set(zone.b, { HV: [400, 400], SIG: [0, 0] })), 'error', /0,15 mm/, 'Fläche am Pad, die neben der Nachbarbahn weiterläuft')
}

{
  // Pads selbst zu eng: bis 0,5 mm gerade heraus nur ein Hinweis je Bauteil, weiter draußen ein Fehler, egal wie gestückelt
  const R = zufall(11), exit = (pitch: number, w: number, u: number, y: number, cut = false, turn = true) => { const t = new Bench(80, 60).part('U1', 'X', 'QFN', 20, 20, [['1', '', 'HV', 0, 0, w, 0.8], ['2', '', 'SIG', pitch, 0, w, 0.8]])
    const split = (p: [number, number][]) => !cut ? p : p.flatMap((q, i): [number, number][] => { if (!i) return [q]; const o = p[i - 1]; return [...Array.from({ length: Math.floor(R() * 6) }, () => R()).sort((a, b) => a - b).map((s): [number, number] => [o[0] + (q[0] - o[0]) * s, o[1] + (q[1] - o[1]) * s]), q] })
    t.track('HV', w, ...split(turn ? [[20, 20], [20, 20.4 + y], [18, 22.4 + y], [18, 40]] : [[20, 20], [20, 40]])).track('SIG', w, ...split([[20 + pitch, 20], [20 + pitch, 40]])); return set(t.b, { HV: [u, u], SIG: [0, 0] }, 0.05) }
  for (const [p, w, u] of [[0.4, 0.28, 60], [0.5, 0.3, 120], [0.65, 0.4, 120], [1.27, 0.6, 400]] as const) {
    const near = [0.1, 0.3, 0.5].map(y => exit(p, w, u, y)), n = runDrc(near[2]).notes ?? []
    const own = n.filter(x => /^U1: Gehäuse selbst enger als/.test(x.text)); ok(near.every(b => !hits(b).length) && own.length === 1, `Raster ${p} mm, ${u} V, bis 0,5 mm gerade heraus: ${own[0]?.text}`)
    ok(hits(exit(p, w, u, 1))[0]?.severity === 'error' && hits(exit(p, w, u, 0.6))[0]?.severity === 'error' && hits(exit(p, w, u, 0, false, false))[0]?.severity === 'error', '… 0,6 mm, 1 mm und ganz gerade: Fehler')
    let odd = 0; for (let i = 0; i < 25; i++) { const y = [0.2, 0.5, 0.6, 1, 3][i % 5], a = exit(p, w, u, y), b = exit(p, w, u, y, true), sum = (x: Board) => { const d = runDrc(x); return JSON.stringify([d.violations.filter(v => v.kind === 'volt').map(v => [v.severity, v.value!.toFixed(2)]), d.notes?.map(q => q.text.replace(/ mit .*/, ''))]) }; if (sum(a) !== sum(b)) odd++ }
    ok(!odd, `… 25 zufällige Stückelungen: ${odd} mit anderem Ergebnis`)
  }
  const wide = runDrc(set(pads(0.6, true).b, { HV: [80, 90], SIG: [0, 5] })).notes ?? []; ok(!wide.length, 'Gehäuse mit genug Abstand: kein Hinweis')
}

console.log('Zoll und Millimeter')
for (const [mil, tab, u, layer] of [[4, 0.1, 48, 'In1.Cu'], [5, 0.13, 48, 'F.Cu'], [5, 0.13, 100, 'F.Cu'], [8, 0.2, 170, 'In1.Cu'], [10, 0.25, 400, 'In1.Cu'], [16, 0.4, 170, 'F.Cu'], [32, 0.8, 400, 'F.Cu']] as const) {
  const at = (gap: number) => hits(set(pair('HV', 'SIG', gap, layer).b, { HV: [u, u], SIG: [0, 0] }, 0.05)).length
  ok(!at(mil * 0.0254) && !at(tab) && !at(tab - 0.004) && at(tab - 0.01) === 1, `${u} V ${layer}: ${mil} mil und ${tab} mm genügen beide, ${(tab - 0.01).toFixed(2)} mm nicht`)
}

console.log('Je nach Ausgabe der Norm')
{
  const at = (u: number, gap: number, layer = 'F.Cu') => set(pair('HV', 'SIG', gap, layer).b, { HV: [u, u], SIG: [0, 0] }), notes = (b: Board) => runDrc(b).notes ?? []
  const b = at(48, 0.127), n = notes(b), g = gutachten(b)
  ok(n.length === 1 && /je nach Ausgabe der Norm zu knapp.*Ausgabe A.*Schutzlack 0,13 mm.*Ausgabe C.*Lötstopplack 0,3 mm.*aus zweiter Hand/.test(n[0].text), `48 V mit 0,127 mm: ${n[0]?.text}`)
  const clean = gutachten(at(48, 0.35)); ok(!runDrc(b).violations.some(v => v.kind === 'volt') && g.verdict === clean.verdict && g.points.length === clean.points.length && g.minor.some(t => /Ausgabe der Norm/.test(t)), `keine Warnung, Urteil unverändert (${g.verdict})`)
  ok(notes(at(170, 0.5)).length === 1 && !notes(at(48, 0.297)).length && !notes(at(170, 0.8)).length, '170 V mit 0,5 mm auch; mit 0,3 und 0,8 mm nicht mehr')
  ok(!notes(at(30, 0.1)).length && !notes(at(24, 0.1)).length && !notes(at(48, 0.127, 'In1.Cu')).length, 'bis 30 V und innen kein Hinweis')
  ok(!notes(at(400, 0.3)).length && hits(at(400, 0.3)).length === 1, 'unter dem Maß der Ausgabe A bleibt es beim Fehler')
}

console.log('Hergeleitet')
{
  // Halbbrücke an ±45 V mit Bootstrap: Schaltknoten, Gates und Bootstrap ohne Eintrag
  const t = new Bench(80, 60).part('Q1', 'IRFB4115PBF', 'TO-220', 20, 20, [['1', 'G', 'GH', 0, 0, 1, 1], ['2', 'D', 'VP', 3, 0, 1, 1], ['3', 'S', 'SWA', 6, 0, 1, 1]]).part('Q2', 'IRFB4115PBF', 'TO-220', 20, 40, [['1', 'G', 'GL', 0, 0, 1, 1], ['2', 'D', 'SWA', 3, 0, 1, 1], ['3', 'S', 'VN', 6, 0, 1, 1]])
    .part('U1', 'IRS2010', 'SOIC-14', 50, 20, [['1', 'VB', 'BST', 0, 0, 0.6, 1], ['2', 'HO', 'HO', 2, 0, 0.6, 1], ['3', 'VS', 'SWA', 4, 0, 0.6, 1]]).part('C1', '1uF', 'C_0805', 50, 30, [['1', '', 'BST', 0, 0, 1, 1], ['2', '', 'SWA', 2, 0, 1, 1]]).part('R1', '10', 'R_0603', 35, 20, [['1', '', 'HO', 0, 0, 1, 1], ['2', '', 'GH', 2, 0, 1, 1]]).part('L1', '15uH', 'L', 35, 45, [['1', '', 'SWA', 0, 0, 3, 3], ['2', '', 'OUT', 9, 0, 3, 3]])
  const b = set(t.b, { VP: [36, 45], VN: [-45, -36] }), v = voltView(limitCtx(b)), n = (s: string) => b.nets.indexOf(s), u = (x: string, y: string) => v.between(n(x), n(y))
  ok(u('SWA', 'VN') === 90 && u('SWA', 'VP') === 90 && u('OUT', 'VP') === 90, `Schaltknoten springt über beide Schienen: ${u('SWA', 'VN')} V gegen VN`)
  ok(u('GH', 'SWA') === 20 && u('HO', 'SWA') === 20 && u('BST', 'SWA') === 20 && u('BST', 'HO') === 20 && u('GL', 'VN') === 20, 'Gate, Treiberausgang und Bootstrap bleiben am Schaltknoten')
  ok(u('BST', 'VN') === 110 && u('GH', 'VP') === 90 && u('GL', 'SWA') === 90, `Bootstrap gegen VN ${u('BST', 'VN')} V, Gate oben gegen VP ${u('GH', 'VP')} V, Gate unten gegen Schaltknoten ${u('GL', 'SWA')} V`)
  const near = set(new Bench(80, 60).part('F1', '1A', 'F', 20, 20, [['1', '', 'HV', 0, 0, 1, 1], ['2', '', 'HV_F', 1.15, 0, 1, 1]]).track('HV', 0.5, [20, 20], [20, 40]).track('HV_F', 0.5, [21.15, 20], [20.6, 30], [20.6, 40]).b, { HV: [380, 400] }); ok(!hits(near).length, 'hinter der Sicherung liegt dieselbe Spannung')
}
if (failed) { console.log(`${failed} Prüfung(en) fehlgeschlagen`); process.exit(1) }
console.log('Alles in Ordnung')
