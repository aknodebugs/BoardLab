// Prüfnetzliste nach IPC-D-356A: feste Spalten, lange Namen, Maße, Langlöcher – geschrieben und wieder gelesen
//   npx tsx tests/ipc356.ts
import { exportIpc356, probePoint, readIpc356 } from '../src/core/export/ipc356'
import { exportGerbers, fabOptionsFor, IPC356_ROLE } from '../src/core/export/gerber'
import { checkNetlist, verifyFab } from '../src/core/export/verify'
import { emptyBoard } from '../src/core/schematic/toBoard'
import { customPad, padOutline, pointInPoly } from '../src/core/geom'
import type { Board, Footprint, Graphic, Pad, Vec2, Via } from '../src/core/model'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FEHLER '} ${m}`); if (!c) failed++ }
const near = (a: number | undefined, b: number, tol = 0.002) => a !== undefined && Math.abs(a - b) <= tol
const P = (x: number, y: number): Vec2 => ({ x, y })
const date = new Date('2026-12-05T10:00:00Z')
const pad = (num: string, x: number, y: number, net: number, more: Partial<Pad> = {}): Pad => ({ num, type: 'smd', shape: 'rect', at: P(x, y), local: P(0, 0), rot: 0, rratio: 0, size: P(1, 0.6), layers: ['F.Cu', 'F.Mask', 'F.Paste'], net, ...more })
const thru = (num: string, x: number, y: number, net: number, more: Partial<Pad> = {}): Pad => pad(num, x, y, net, { type: 'thru', shape: 'circle', size: P(1.8, 1.8), drill: { d: 1 }, layers: ['F.Cu', 'B.Cu', 'F.Mask', 'B.Mask'], ...more })
const fp = (ref: string, pads: Pad[], graphics: Graphic[] = []): Footprint => ({ ref, value: '', lib: 'T:P', at: pads[0].at, rot: 0, side: 'top', pads, graphics, localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: false })
const via = (x: number, y: number, net: number, more: Partial<Via> = {}): Via => ({ at: P(x, y), d: 0.6, drill: 0.3, net, ...more })
const board = (nets: string[], fps: Footprint[], vias: Via[] = []): Board => ({ ...emptyBoard('Netzliste', 60, 40), nets: ['', ...nets], footprints: fps, vias })
const write = (b: Board, units: 'mm' | 'inch' = 'inch') => exportIpc356(b, { units, date }), records = (t: string) => t.split('\n').filter(l => /^[03]\d7/.test(l)), col = (l: string, a: number, b = a) => l.slice(a - 1, b)

console.log('Spalten')
{
  const b = board(['GND', 'VCC'], [fp('R1', [pad('1', 10.16, 12.7, 1, { rot: 90 }), pad('2', 12, 12.7, 2)]), fp('J1', [thru('1', 20, 10, 1)])], [via(30, 10, 2)])
  const t = write(b), l = records(t), r = l.find(x => col(x, 21, 26) === 'R1    ' && col(x, 28) === '1')!
  ok(l.length === 4 && l.every(x => x.length === 80) && t.split('\n').every(x => x.length <= 80), 'jeder Testsatz hat 80 Zeichen, keine Zeile mehr')
  ok(r === '327GND              R1    -1          A01X+004000Y-005000X0394Y0236R090 S2      ', `SMD-Satz Zeichen für Zeichen („${r.trimEnd()}")`)
  const v = l.find(x => col(x, 21, 23) === 'VIA')!
  ok(v === '317VCC              VIA        MD0118PA00X+011811Y-003937X0236Y0000R000 S3      ', `Via-Satz: rund = Höhe 0 („${v.trimEnd()}")`)
  ok(t.startsWith('P  JOB   Netzliste\n') && /^P {2}UNITS CUST 0$/m.test(t) && /^P {2}VER {3}IPC-D-356A$/m.test(t) && t.trimEnd().endsWith('\n999'), 'Kopf beginnt mit JOB, Werte ab Spalte 10, Endsatz 999')
  const names = l.map(x => col(x, 4, 17))
  ok(names.every((n, i) => !i || names[i - 1] <= n), 'nach Netzen geordnet')
  const mm = readIpc356(write(b, 'mm')), inch = readIpc356(t)
  ok(mm.units === 'mm' && inch.units === 'inch' && mm.records.every((x, i) => near(x.x, inch.records[i].x) && near(x.y, inch.records[i].y) && near(x.w, inch.records[i].w) && near(x.h, inch.records[i].h)), 'Zoll und Millimeter ergeben dieselbe Platine')
}

console.log('Netznamen')
{
  const long = '/Netzteil/Gleichrichter/Ausgang/Glaettung/Sensorleitung_fuer_die_Rueckfuehrung_der_Ausgangsspannung_A'
  const nets = ['GND', 'gnd', 'A_B', 'A B', 'A~B', '电源', '电池', 'Größe', 'U_ÜBER', 'NNAME1', 'N/C', long, long.slice(0, -1) + 'B', 'x'.repeat(70) + long.slice(-60), '/ABCDEFGHIJKLM', '/ABCDEFGHIJKLMN', 'back\\slash', '5V±5%']
  const b = board(nets, [fp('U1', nets.map((_, i) => pad(String(i + 1), 2 + i * 2, 10, i + 1)))]), t = write(b), r = readIpc356(t)
  ok(nets.every((n, i) => r.records.find(x => x.pin === String(i + 1))!.net === n), 'jeder Name kommt unverändert zurück, auch lange, gleich endende, chinesische')
  const short = new Set(records(t).map(l => col(l, 4, 17).trim().toUpperCase())), alias = [...r.aliases.values()]
  ok(short.size === nets.length && new Set(alias.map(a => a.toUpperCase())).size === alias.length && alias.every(a => a.length <= 58 && /^[!-~]+$/.test(a)), `in den Testsätzen sind alle ${short.size} Namen verschieden, auch ohne Groß- und Kleinschreibung`)
  ok(r.aliases.get(records(t).find(l => col(l, 28, 31).trim() === '16')!.slice(3, 17).trim()) === '/ABCDEFGHIJKLMN' && records(t).some(l => col(l, 4, 17) === '/ABCDEFGHIJKLM'), '14 Zeichen direkt, ab 15 über NNAME')
  ok(t.split('\n').filter(l => /^P {2}NNAME/.test(l)).every(l => /^P {2}NNAME\d+ +$/.test(l.slice(0, 14)) && l[14] !== ' ' && l.length <= 72), 'P-Satz: Alias in Spalte 4–13, Name ab Spalte 15 bis höchstens 72')
  ok([...r.aliases.keys()].every(a => t.split('\n').some(l => /^3/.test(l) && col(l, 4, 17).trim() === a)) && !t.includes('电') && /^[\x20-\x7e\n]*$/.test(t), 'nur ASCII in der Datei')
  ok(checkNetlist(b, t).state === 'ok', 'Gegenprüfung: ' + checkNetlist(b, t).detail)
}
{
  const b = board(['A', 'unconnected-(U1-Pad3)'], [fp('U1', [pad('1', 10, 10, 1), pad('2', 12, 10, 0), pad('3', 14, 10, 2)])]), r = readIpc356(write(b)).records
  ok(r.map(x => x.net).sort().join() === 'A,N/C,N/C', 'ohne Netz und „unconnected-…": N/C')
}

console.log('Bezeichner und Pins')
{
  const b = board(['A', 'B', 'C'], [
    fp('CONNECTOR_1', [pad('SHIELD1', 5, 5, 1), pad('SHIELD2', 7, 5, 2), pad('1', 9, 5, 3)]), fp('CONNECTOR_2', [pad('SHIELD1', 5, 9, 1)]), fp('CONN~1', [pad('SH~1', 5, 13, 1), pad('SHIELD1', 7, 13, 2)]),
    fp('Р1', [pad('1', 20, 5, 1)]), fp('P1', [pad('1', 20, 9, 1)]), fp('VIA', [pad('1', 20, 13, 1), pad('', 22, 13, 1)]), fp('', [pad('1', 30, 5, 1)]), fp('Stecker für Motor', [pad('+', 30, 9, 1)])
  ], [via(40, 5, 1)])
  const t = write(b), r = readIpc356(t), pairs = records(t).map(l => col(l, 21, 31)), names = b.footprints.flatMap(f => f.pads.map(p => `${f.ref || 'NOREF'}|${p.num}`)).sort()
  ok(r.records.filter(x => !(x.ref === 'VIA' && x.mid && x.drill)).map(x => `${x.ref}|${x.pin}`).sort().join() === names.join(), 'lange und gleich beginnende Namen kommen vollständig zurück')
  ok(new Set(pairs).size === pairs.length && pairs.every(p => p.length === 11), 'gekürzt sind sie eindeutig: ' + pairs.map(p => p.replace(/ /g, '')).join(' '))
  ok(/^C {2}REF {3}CONN~\w CONNECTOR_1$/m.test(t) && /^C {2}PIN {3}CONN~\w SH\w*~\w SHIELD1$/m.test(t), 'Kommentarzeilen nennen die vollen Namen')
  ok(checkNetlist(b, t).state === 'ok', 'Gegenprüfung: ' + checkNetlist(b, t).detail)
}

console.log('Maße, Löcher, Langlöcher')
{
  const slot = thru('S1', 10, 20, 1, { shape: 'oval', size: P(1.2, 2.4), drill: { d: 0.6, w: 1.8 }, rot: 90 }), off = thru('2', 20, 20, 2, { size: P(3, 2), shape: 'rect', drill: { d: 1, off: P(0.5, 0) } })
  const b = board(['A', 'B'], [fp('J1', [slot, off]), fp('H1', [pad('', 30, 20, 0, { type: 'np_thru', shape: 'circle', size: P(3.2, 3.2), drill: { d: 3.2 }, layers: ['F.Mask', 'B.Mask'] })]), fp('U1', [pad('9', 45, 20, 1, { size: P(30, 5) })])])
  const t = write(b), r = readIpc356(t).records, of = (ref: string, pin: string) => r.find(x => x.ref === ref && x.pin === pin)!
  ok(near(of('J1', 'S1').drill, 0.6) && near(of('J1', 'S1').slot?.x, 0.6) && near(of('J1', 'S1').slot?.y, 1.8) && of('J1', 'S1').rot === 90 && /^C {2}SLOT +J1-S1 X\S+ 0\.600 x 1\.800 mm$/m.test(t), 'Langloch: schmale Seite in Spalte 33, beide Maße im Kommentar')
  ok(near(of('J1', '2').x, 20.5) && near(of('J1', '2').y, 20), 'versetzte Bohrung: gemessen wird am Loch')
  ok(of('H1', '').type === '367' && of('H1', '').plated === false && of('H1', '').net === 'N/C' && near(of('H1', '').drill, 3.2), 'Loch ohne Hülse: Satz 367, U')
  ok(near(of('U1', '9').w, 30) && near(of('U1', '9').h, 5) && records(t).some(l => col(l, 58, 62) === 'X9999') && /^C {2}SIZE +U1-9 X\S+ 30\.000 x 5\.000 mm$/m.test(t), 'Pad über 25,4 mm: Spalte voll, wahres Maß im Kommentar')
  const m = readIpc356(write(b, 'mm')).records.find(x => x.ref === 'U1')!
  ok(near(m.w, 30, 1e-9), 'im metrischen Format ebenso (dort schon ab 10 mm)')
  ok(checkNetlist(b, t).state === 'ok', 'Gegenprüfung: ' + checkNetlist(b, t).detail)
}

{
  // Bohrungen, die nicht in vier Ziffern passen: metrisch ab 10 mm, in Zoll ab 25,4 mm
  const big = (d: number, num = '', more: Partial<Pad> = {}) => pad(num, 30, 20, 0, { type: 'np_thru', shape: 'circle', size: P(d, d), drill: { d }, layers: ['F.Mask', 'B.Mask'], ...more })
  const b = board(['A'], [fp('H1', [big(12.5)]), fp('H2', [{ ...big(30), at: P(50, 20) }]), fp('J1', [thru('1', 10, 20, 1, { size: P(16, 16), drill: { d: 11, w: 14 } })])])
  for (const units of ['mm', 'inch'] as const) {
    const t = write(b, units), r = readIpc356(t).records, of = (ref: string) => r.find(x => x.ref === ref)!
    ok(near(of('H1').drill, 12.5, 0.003) && near(of('H2').drill, 30, 0.003) && near(of('J1').drill, 11, 0.003) && near(of('J1').slot?.y, 14, 0.003) && /^C {2}DRILL H2 X\S+ 30\.000 mm$/m.test(t) && t.split('\n').every(l => l.length <= 80), `große Bohrungen (${units}): Spalte voll, wahres Maß im Kommentar und zurückgelesen`)
    ok(checkNetlist(b, t).state === 'ok', 'Gegenprüfung: ' + checkNetlist(b, t).detail)
  }
  ok(!/DRILL/.test(write(b).replace(/^C {2}DRILL H2.*$/m, '')), 'was in die Spalte passt, bekommt keinen Kommentar')
}

console.log('Messpunkt, Zugang, Lötstopp')
{
  // L-förmiges Pad, dessen Mitte neben dem Kupfer liegt
  const L = pad('1', 10, 10, 1, { ...customPad([P(-1.5, -1.5), P(1.5, -1.5), P(1.5, -1.1), P(-1.1, -1.1), P(-1.1, 1.5), P(-1.5, 1.5)]) }), q = probePoint(L)
  ok(!pointInPoly(10, 10, padOutline(L)) && pointInPoly(q.x, q.y, padOutline(L)), 'eigene Form mit leerer Mitte: Messpunkt liegt auf dem Kupfer')
  const open: Graphic = { layer: 'F.Mask', shape: { t: 'poly', pts: [P(29, 9), P(31, 9), P(31, 11), P(29, 11)], w: 0, fill: true } }
  const b = board(['A'], [fp('U1', [L, pad('2', 20, 10, 1, { layers: ['F.Cu'] }), pad('3', 30, 10, 1, { layers: ['F.Cu'] }), pad('4', 35, 10, 1, { layers: ['B.Cu', 'B.Mask'] }), pad('', 40, 10, 1, { layers: ['F.Paste'] })], [open]),
    fp('J1', [thru('1', 10, 20, 1), thru('2', 15, 20, 1, { layers: ['F.Cu', 'F.Mask'], bare: ['B.Cu'] })])], [via(20, 20, 1, { tentTop: false }), via(25, 20, 1, { bare: ['F.Cu'], tentBottom: false }), via(30, 20, 1, { tentTop: true, tentBottom: true })])
  const r = readIpc356(write(b)).records, of = (ref: string, pin: string) => r.find(x => x.ref === ref && x.pin === pin)!, v = (x: number) => r.find(q => q.ref === 'VIA' && near(q.x, x))!
  ok(r.length === 9 && !r.some(x => near(x.x, 40)), 'reine Schablonenöffnung ist kein Testpunkt')
  ok(of('U1', '1').mask === 2 && of('U1', '2').mask === 3 && of('U1', '3').mask === 2 && of('U1', '4').mask === 1 && of('U1', '4').access === 2, 'Lack: frei, abgedeckt, frei durch gezeichnete Öffnung; unten Zugang 2')
  ok(of('J1', '1').access === 0 && of('J1', '1').mask === 0 && of('J1', '2').access === 1 && of('J1', '2').mask === 2, 'Durchsteckpad: beide Seiten, ohne Ring unten nur oben')
  ok(v(20).mask === 2 && v(20).access === 0 && v(25).access === 2 && v(25).mask === 1 && v(30).mask === 3, 'Vias: Zugang nach Ringen, Lack je Seite')
}

console.log('Gegenprüfung findet Fehler')
{
  const b = board(['GND', 'VCC'], [fp('U1', [pad('1', 10, 10, 1), pad('2', 12, 10, 2)]), fp('J1', [thru('1', 20, 10, 1), thru('2', 24, 10, 2, { drill: { d: 0.6, w: 1.4 }, size: P(1.4, 2.2), shape: 'oval' })])], [via(30, 10, 1)])
  const t = write(b), bad = (from: string | RegExp, to: string) => { const n = t.replace(from, to); return n === t ? 'nichts geändert' : checkNetlist(b, n).state === 'fail' ? checkNetlist(b, n).detail : 'nicht bemerkt' }
  const swap = t.replace(/^327GND/gm, '327TMP').replace(/^327VCC/gm, '327GND').replace(/^327TMP/gm, '327VCC')
  ok(checkNetlist(b, t).state === 'ok' && /falsches Netz.*U1/.test(checkNetlist(b, swap).detail), 'vertauschte Netze: ' + checkNetlist(b, swap).detail)
  const cases: [string, string | RegExp, string, RegExp][] = [
    ['falsche Bohrung', /D0118P/, 'D0138P', /falsche Bohrung/], ['ohne Hülse', /D0394P/, 'D0394U', /falsche Bohrung/], ['falscher Pin', 'U1    -1   ', 'U1    -7   ', /fehlt/], ['falscher Ort', 'X+003937Y-003937', 'X+003947Y-003937', /fehlt/],
    ['falsches Maß', /X0394Y0236/, 'X0364Y0236', /falsches Padmaß/], ['falscher Zugang', /A01X/, 'A02X', /falscher Zugang/], ['Langloch verschwiegen', /^C {2}SLOT.*\n/m, '', /Langloch/], ['Endsatz fehlt', '\n999\n', '\n', /999 fehlt/], ['Satz fehlt', /^317GND +VIA.*\n/m, '', /fehlt \(z\. B\. Via/]
  ]
  for (const [name, a, c, want] of cases) ok(want.test(bad(a, c)), `${name}: ${bad(a, c)}`)
  ok(/ohne Gegenstück/.test(checkNetlist(b, t.replace(/^(327GND.*)$/m, '$1\n$1')).detail), 'doppelter Satz fällt auf')
  ok(checkNetlist(b, t.replace('\nC\n', '\nC\n378GND              L01 X0100  X+000100Y+000100\n')).state === 'unknown', 'unbekannte Satzart: nicht als geprüft ausgegeben')
  const f = exportGerbers(b, { ...fabOptionsFor(b), date }), res = verifyFab(b, f, fabOptionsFor(b))
  ok(res.every(x => x.ok) && res.find(x => x.role === IPC356_ROLE)!.detail.startsWith('5 Testpunkte (4 Pads, 1 Via)'), 'im Paket: ' + res.find(x => x.role === IPC356_ROLE)!.detail)
}

console.log(failed ? `\n${failed} Prüfung(en) fehlgeschlagen` : '\nPrüfnetzliste: alles in Ordnung')
process.exit(failed ? 1 : 0)
