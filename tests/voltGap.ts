// Abstand aus der Spannung (IPC-2221A Tab. 6-1): gemeldet, auch wenn die eingestellte Regel weniger verlangt.
//   npx tsx tests/voltGap.ts
import { runDrc, type Violation } from '../src/core/drc'
import type { Board } from '../src/core/model'
import { limitCtx } from '../src/core/review/derating'
import { rulesOf } from '../src/core/rules'
import { voltView } from '../src/core/safety/voltGap'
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
one(hits(set(pair('HV', 'SIG', 0.15).b, { HV: [380, 400], SIG: [0, 3.3] })), 'error', /0,15 mm.*bis zu 400 V sind 0,8 mm nötig \(IPC-2221A.*unter Lack/, '400 V neben 3,3 V, Regel 0,1 mm eingehalten')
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
