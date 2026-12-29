// Längenabgleich und Differenzpaare prüfen:  npx tsx tests/lengths.ts
import { importBoard } from '../src/core/importBoard'
import { lengthReport, matchLengths, netLengths, pairOf, partnerStart, suggestPairs, tuneNet } from '../src/core/edit/lengths'
import { rulesOf } from '../src/core/rules'
import { setNetCurrent } from '../src/core/current/ampacity'
import { runDrc } from '../src/core/drc'
import { demoKicadPcb } from '../src/core/demo'
import type { Board } from '../src/core/model'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const errs = (b: Board) => { const m: Record<string, number> = {}; for (const v of runDrc(b).violations) if (v.severity === 'error') m[v.kind] = (m[v.kind] ?? 0) + 1; return m }
const f2 = (v: number) => v.toFixed(2)

// Platine 60 × 30 mm: Bus D0..D2 mit verschieden langen Bahnen, Paar USB_DP/USB_DM, ein fremdes Netz als Hindernis
const pad = (num: string, x: number, y: number, net: number, name: string) => `(pad "${num}" smd rect (at ${x} ${y}) (size 0.6 0.4) (layers "F.Cu" "F.Paste" "F.Mask") (net ${net} "${name}"))`
const seg = (x1: number, y1: number, x2: number, y2: number, net: number, w = 0.2) => `(segment (start ${x1} ${y1}) (end ${x2} ${y2}) (width ${w}) (layer "F.Cu") (net ${net}))`
const pcb = `(kicad_pcb (version 20221018) (generator test) (general (thickness 1.6)) (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (44 "Edge.Cuts" user))
  (net 0 "") (net 1 "D0") (net 2 "D1") (net 3 "D2") (net 4 "USB_DP") (net 5 "USB_DM") (net 6 "GND")
  (footprint "T:P" (layer "F.Cu") (at 0 0) (property "Reference" "U1") (property "Value" "x") (attr smd)
    ${pad('1', 5, 5, 1, 'D0')} ${pad('2', 5, 9, 2, 'D1')} ${pad('3', 5, 13, 3, 'D2')} ${pad('4', 5, 20, 4, 'USB_DP')} ${pad('5', 5, 20.6, 5, 'USB_DM')})
  (footprint "T:Q" (layer "F.Cu") (at 0 0) (property "Reference" "U2") (property "Value" "y") (attr smd)
    ${pad('1', 50, 5, 1, 'D0')} ${pad('2', 35, 9, 2, 'D1')} ${pad('3', 30, 13, 3, 'D2')} ${pad('4', 45, 20, 4, 'USB_DP')} ${pad('5', 42, 20.6, 5, 'USB_DM')} ${pad('6', 20, 16, 6, 'GND')} ${pad('7', 40, 16, 6, 'GND')})
  ${seg(5, 5, 50, 5, 1)} ${seg(5, 9, 35, 9, 2)} ${seg(5, 13, 30, 13, 3)} ${seg(5, 20, 45, 20, 4)} ${seg(5, 20.6, 42, 20.6, 5)}
  ${seg(20, 16, 40, 16, 6, 0.4)}
  (gr_rect (start 0 0) (end 60 30) (stroke (width 0.1) (type default)) (fill none) (layer "Edge.Cuts")))`
let b = importBoard('len.kicad_pcb', new TextEncoder().encode(pcb))
const N = (name: string) => b.nets.indexOf(name)

console.log('Längen messen')
const L = netLengths(b)
ok(Math.abs(L[N('D0')].tracks - 45) < 1e-6 && Math.abs(L[N('D1')].tracks - 30) < 1e-6, `D0 = ${f2(L[N('D0')].tracks)} mm, D1 = ${f2(L[N('D1')].tracks)} mm`)
ok(L[N('D0')].pads === 2, 'Anschlüsse gezählt')

console.log('Differenzpaare erkennen')
const sug = suggestPairs(b)
ok(sug.length > 0 && sug.every(p => p.skew === undefined), 'vorgeschlagenes Paar ohne eigene Grenze: Es gilt der Richtwert')
ok(sug.length === 1 && sug[0].p === 'USB_DP' && sug[0].n === 'USB_DM' && sug[0].name === 'USB', 'USB_DP/USB_DM als Paar „USB" erkannt: ' + JSON.stringify(sug.map(s => s.name)))
{
  const fake = { ...b, nets: [...b.nets, 'CANH', 'CANL', 'LED+', 'LED-', 'TX0P', 'TX0N', 'VCAP', 'VCAN'] }
  const s2 = suggestPairs(fake).map(p => p.name).sort()
  ok(s2.includes('CAN') && !s2.includes('LED') && s2.includes('TX0') && !s2.some(n => n.startsWith('VCA')), 'CANH/CANL, TX0P/TX0N erkannt, LED+/LED− und VCAP/VCAN nicht: ' + s2.join(', '))
}

console.log('Prüfen gegen Gruppe und Paar')
let rules = { ...rulesOf(b), lengthGroups: [{ name: 'Bus', nets: ['D*'], tol: 0.5 }], diffPairs: [{ ...sug[0], skew: 0.2 }] }
b = { ...b, rules }
// Das Paar liegt hier mit Absicht weit auseinander; die Meldung dazu prüft nachmessen.ts
const APART = /Spalt|nebeneinander/
{
  const r = lengthReport(b)
  const g = r.groups[0]
  ok(g.items.length === 3 && Math.abs(g.target - 45) < 1e-6, `Gruppe Bus: 3 Netze, Ziel = längstes = ${f2(g.target)} mm`)
  ok(g.items.filter(i => i.state === 'short').length === 2 && !g.ok, 'D1 und D2 zu kurz')
  ok(!r.pairs[0].ok && Math.abs(r.pairs[0].skew - 3) < 1e-6, `Paar USB: Unterschied ${f2(r.pairs[0].skew)} mm`)
  const drc = runDrc(b).violations.filter(v => v.kind === 'length' && !APART.test(v.text))
  ok(drc.length === 3, `Regelprüfung meldet 3 Längenhinweise (${drc.length})`)
}

console.log('Angleichen mit Mäandern')
const before = errs(b)
{
  const r = tuneNet(b, N('D1'), 45, { maxAmp: 1.5 })
  ok(r.reached && Math.abs(r.after - 45) < 0.05, `D1: ${f2(r.before)} → ${f2(r.after)} mm (${r.meanders} Mäander)`)
  const e = errs(r.board)
  ok(Object.keys(e).every(k => (e[k] ?? 0) <= (before[k] ?? 0)), 'keine neuen Fehler in der Regelprüfung: ' + JSON.stringify(e))
}
{
  // D2 läuft 3 mm über der GND-Bahn: der Mäander darf sie nicht berühren
  const m = matchLengths(b, { maxAmp: 2 })
  const r = lengthReport(m.board)
  const st = r.groups[0].items.map(i => `${i.name} ${f2(i.length)} ${i.state}`).join(', ')
  ok(r.groups[0].ok, 'Gruppe Bus danach in Toleranz: ' + st)
  ok(r.pairs[0].ok, `Paar USB danach in Toleranz: Unterschied ${f2(r.pairs[0].skew)} mm`)
  const e = errs(m.board)
  ok(Object.keys(e).every(k => (e[k] ?? 0) <= (before[k] ?? 0)), 'keine neuen Fehler (Abstand zu GND, Paarpartner): ' + JSON.stringify(e))
  ok(runDrc(m.board).violations.filter(v => v.kind === 'length' && !APART.test(v.text)).length === 0, 'keine Längenhinweise mehr')
  // Mäander hält zum fremden Netz GND den Regelabstand – das sagt die DRC oben; zusätzlich: liegt D2 noch über y = 13 ± 2?
  const d2 = m.board.tracks.filter(t => t.net === N('D2'))
  ok(d2.every(t => Math.max(t.a.y, t.b.y) <= 16 - 0.2 - rulesOf(b).clearance - 0.1 + 1e-6), 'D2-Mäander bleibt vor der GND-Bahn')
}
{
  // Zu wenig Platz: Ausschlag zu klein für das Ziel → Rest wird gemeldet
  const r = tuneNet(b, N('D2'), 200, { maxAmp: 0.5 })
  ok(!r.reached && !!r.reason, 'unerreichbares Ziel wird gemeldet: ' + r.reason)
}
{
  // feste Zielvorgabe, zu langes Netz
  const r2 = { ...rules, lengthGroups: [{ name: 'Bus', nets: ['D*'], tol: 0.5, target: 40 }] }
  const m = matchLengths({ ...b, rules: r2 }, { maxAmp: 2 })
  ok(m.tooLong.length === 1 && m.tooLong[0].startsWith('D0'), 'D0 über der festen Vorgabe 40 mm wird als zu lang gemeldet')
}

console.log('Paar gemeinsam verlegen: Partner finden')
{
  const p = pairOf(b, rules, N('USB_DP'))
  ok(!!p && p.partner === N('USB_DM') && p.positive, 'Partner von USB_DP ist USB_DM')
  const at = partnerStart(b, N('USB_DM'), { x: 5, y: 20 }, 'F.Cu')
  ok(!!at && Math.abs(at.x - 5) < 1e-6 && Math.abs(at.y - 20.6) < 1e-6, 'Startpad des Partners neben dem eigenen Pad gefunden')
}

console.log('Signalweg statt Summe aller Bahnen')
{
  const p1 = (x: number, y: number, net = 1, more = '') => `(pad "1" smd rect (at ${x} ${y}) (size 0.6 0.4) (layers "F.Cu") (net ${net} "S${net}")${more})`
  const fp = (ref: string, pads: string) => `(footprint "T:P" (layer "F.Cu") (at 0 0) (property "Reference" "${ref}") (attr smd) ${pads})`
  const sg = (x1: number, y1: number, x2: number, y2: number, net = 1, l = 'F.Cu') => `(segment (start ${x1} ${y1}) (end ${x2} ${y2}) (width 0.2) (layer "${l}") (net ${net}))`
  const via = (x: number, y: number, net = 1) => `(via (at ${x} ${y}) (size 0.6) (drill 0.3) (layers "F.Cu" "B.Cu") (net ${net}))`
  const make = (body: string, layers = '(0 "F.Cu" signal) (31 "B.Cu" signal)') => importBoard('w.kicad_pcb', new TextEncoder().encode(`(kicad_pcb (version 20221018) (generator test) (general (thickness 1.6)) (layers ${layers} (44 "Edge.Cuts" user)) (net 0 "") (net 1 "S1") (net 2 "S2") ${body}
    (gr_rect (start 0 0) (end 80 60) (stroke (width 0.1) (type default)) (fill none) (layer "Edge.Cuts")))`))
  const one = (b: Board) => netLengths(b)[1]
  // U1 –30 mm– U2, dazu 12 mm Stichleitung zum Pull-up R1 und 5 mm zum Prüfpunkt
  const stub = one(make([fp('U1', p1(5, 10)), fp('U2', p1(35, 10)), fp('R1', p1(20, 22)), fp('TP1', p1(10, 5)), sg(5, 10, 35, 10), sg(20, 10, 20, 22), sg(10, 10, 10, 5)].join(' ')))
  ok(Math.abs(stub.total - 30) < 1e-6 && Math.abs(stub.tracks - 47) < 1e-6 && stub.path?.from === 'U1.1' && stub.path?.to === 'U2.1', `Stichleitungen zählen nicht: ${f2(stub.total)} mm von ${stub.path?.from} nach ${stub.path?.to} (alle Bahnen ${f2(stub.tracks)} mm)`)
  // Abzweig mitten auf der Bahn, die Bahn ist dort nicht geteilt
  const three = one(make([fp('U1', p1(5, 10)), fp('U2', p1(35, 10)), fp('U3', p1(25, 40)), sg(5, 10, 35, 10), sg(25, 10, 25, 40)].join(' ')))
  ok(Math.abs(three.total - 50) < 1e-6 && !!three.path?.branched, `drei Bauteile: längster Weg ${f2(three.total)} mm (20 + 30)`)
  // Ringleitung: der kürzere Weg gilt
  const ring = one(make([fp('U1', p1(5, 10)), fp('U2', p1(35, 10)), sg(5, 10, 35, 10), sg(5, 10, 5, 30), sg(5, 30, 35, 30), sg(35, 30, 35, 10)].join(' ')))
  ok(Math.abs(ring.total - 30) < 1e-6, `Ringleitung: kürzester Weg ${f2(ring.total)} mm`)
  // 4 Lagen, Wechsel nur bis zur ersten Innenlage: nicht die ganze Platinendicke
  const inner = one(make([fp('U1', p1(5, 10)), fp('U2', p1(35, 10)), sg(5, 10, 15, 10), via(15, 10), sg(15, 10, 25, 10, 1, 'In1.Cu'), via(25, 10), sg(25, 10, 35, 10)].join(' '), '(0 "F.Cu" signal) (1 "In1.Cu" signal) (2 "In2.Cu" signal) (31 "B.Cu" signal)'))
  ok(inner.path?.vias === 2 && inner.total > 30.1 && inner.total < 31, `Lagenwechsel nach innen: ${f2(inner.total)} mm mit 2 Vias (bis unten wären es ${f2(30 + 2 * 1.6)} mm)`)
  // Bahnende im Pad, aber nicht in seiner Mitte; und Kupfer, das sich nur überlappt
  const loose = one(make([fp('U1', p1(5, 10)), fp('U2', p1(35, 10)), sg(5.2, 10, 20, 10), sg(20.1, 10.05, 34.8, 10.05)].join(' ')))
  ok(!!loose.path && Math.abs(loose.total - 30) < 0.15, `ungenaue Enden: ${f2(loose.total)} mm`)
  const open = one(make([fp('U1', p1(5, 10)), fp('U2', p1(35, 10)), sg(5, 10, 18, 10), sg(22, 10, 35, 10)].join(' ')))
  ok(!open.path && Math.abs(open.total - 26) < 1e-6, 'offene Verbindung: kein Signalweg, nur die Summe der Bahnen')

  // Mäander nur im Signalweg, nie in der Stichleitung – und er hält Abstand zu eigenen Pads, Vias und Bahnen
  const tb = make([fp('U1', p1(5, 10)), fp('U2', p1(30, 10)), fp('TP1', p1(20, 50)), sg(5, 10, 30, 10), sg(20, 10, 20, 50)].join(' '))
  const r = tuneNet(tb, 1, 32, { maxAmp: 2 })
  ok(r.reached && Math.abs(r.after - 32) < 0.05 && r.board.tracks.some(t => t.a.x === 20 && t.b.y === 50), `Mäander im Signalweg: ${f2(r.before)} → ${f2(r.after)} mm, die Stichleitung bleibt gerade`)
  const { signalPath } = await import('../src/core/edit/signalPath')
  const sp = signalPath(r.board, 1)!
  ok(Math.abs(sp.length - r.after) < 1e-6 && Math.abs(r.board.tracks.reduce((s, t) => s + Math.hypot(t.a.x - t.b.x, t.a.y - t.b.y), 0) - 40 - sp.length) < 0.02, 'kein Schenkel überbrückt: Signalweg = Summe der Bahnen ohne Stichleitung')
}

console.log('HDMI: CK und D0 bis D2 am Stecker')
{
  const f0 = b.footprints[0], nets = ['', 'A_CK_P', 'A_CK_N', 'A_D0_P', 'A_D0_N', 'X_D1_P', 'X_D1_N']
  const plug = (value: string, on: number[]) => ({ ...f0, ref: 'J' + on[0], value, lib: '', pads: on.map(n => ({ ...f0.pads[0], num: String(n), net: n })) })
  const by = Object.fromEntries(suggestPairs({ ...b, rules: undefined, nets, footprints: [plug('HDMI-A', [1, 2, 3, 4]), plug('Kamera', [5, 6])] } as Board).map(p => [p.name, p.kind]))
  ok(by.A_CK === 'hdmi' && by.A_D0 === 'hdmi' && 'X_D1' in by && by.X_D1 === undefined, 'am HDMI-Stecker HDMI mit 100 Ω, anderswo bleibt die Schnittstelle offen')
}

console.log('Demo-Platine: ohne Gruppen keine Längenhinweise, Regeln bleiben speicherbar')
{
  const demo = importBoard('demo.kicad_pcb', new TextEncoder().encode(demoKicadPcb()))
  ok(runDrc(demo).violations.every(v => v.kind !== 'length'), 'keine Längenhinweise ohne Gruppen')
  // Ansicht, Regelprüfung und Layoutnote: ein Wert je Paar, auch wenn die Leitungen Abzweige haben
  const { routeMetrics } = await import('../src/core/quality/routeMetrics'), { netElectrics } = await import('../src/core/current/overview')
  const seen = netElectrics(demo, { impedance: false }).pairs, note = routeMetrics(demo).pairs, bare = netLengths(demo, new Set())
  ok(note.length > 0 && note.every(p => Math.abs((seen.find(x => x.name === p.name)?.length?.skew ?? -1) - p.skew) < 0.01), `Längenunterschied überall gleich: ${note.map(p => `${p.name} ${f2(p.skew)} mm`).join(', ')}`)
  const sum = (n: string) => bare[demo.nets.findIndex(x => x.replace(/^\//, '') === n)].tracks; ok(note.some(p => Math.abs(Math.abs(sum(p.p) - sum(p.n)) - p.skew) > 0.5), 'gemessen wird der Signalweg, nicht das ganze Kupfer')
  const r = setNetCurrent(rulesOf(demo), 'GND', 1)
  ok(r.lengthGroups === undefined, 'andere Regeländerungen lassen Gruppen unberührt')
}

if (failed) { console.log(`\n${failed} Fehler`); process.exit(1) }
console.log('\nLängenabgleich: alles in Ordnung')
