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
const pad = (num: string, x: number, y: number, net: number, name: string) => `(pad "${num}" smd rect (at ${x} ${y}) (size 0.6 0.6) (layers "F.Cu" "F.Paste" "F.Mask") (net ${net} "${name}"))`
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
ok(sug.length === 1 && sug[0].p === 'USB_DP' && sug[0].n === 'USB_DM' && sug[0].name === 'USB', 'USB_DP/USB_DM als Paar „USB" erkannt: ' + JSON.stringify(sug.map(s => s.name)))
{
  const fake = { ...b, nets: [...b.nets, 'CANH', 'CANL', 'LED+', 'LED-', 'TX0P', 'TX0N', 'VCAP', 'VCAN'] }
  const s2 = suggestPairs(fake).map(p => p.name).sort()
  ok(s2.includes('CAN') && s2.includes('LED') && s2.includes('TX0') && !s2.some(n => n.startsWith('VCA')), 'CANH/CANL, LED+/LED−, TX0P/TX0N erkannt, VCAP/VCAN nicht: ' + s2.join(', '))
}

console.log('Prüfen gegen Gruppe und Paar')
let rules = { ...rulesOf(b), lengthGroups: [{ name: 'Bus', nets: ['D*'], tol: 0.5 }], diffPairs: [{ ...sug[0], skew: 0.2 }] }
b = { ...b, rules }
{
  const r = lengthReport(b)
  const g = r.groups[0]
  ok(g.items.length === 3 && Math.abs(g.target - 45) < 1e-6, `Gruppe Bus: 3 Netze, Ziel = längstes = ${f2(g.target)} mm`)
  ok(g.items.filter(i => i.state === 'short').length === 2 && !g.ok, 'D1 und D2 zu kurz')
  ok(!r.pairs[0].ok && Math.abs(r.pairs[0].skew - 3) < 1e-6, `Paar USB: Unterschied ${f2(r.pairs[0].skew)} mm`)
  const drc = runDrc(b).violations.filter(v => v.kind === 'length')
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
  ok(runDrc(m.board).violations.filter(v => v.kind === 'length').length === 0, 'keine Längenhinweise mehr')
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

console.log('Demo-Platine: ohne Gruppen keine Längenhinweise, Regeln bleiben speicherbar')
{
  const demo = importBoard('demo.kicad_pcb', new TextEncoder().encode(demoKicadPcb()))
  ok(runDrc(demo).violations.every(v => v.kind !== 'length'), 'keine Längenhinweise ohne Gruppen')
  const r = setNetCurrent(rulesOf(demo), 'GND', 1)
  ok(r.lengthGroups === undefined, 'andere Regeländerungen lassen Gruppen unberührt')
}

if (failed) { console.log(`\n${failed} Fehler`); process.exit(1) }
console.log('\nLängenabgleich: alles in Ordnung')
