// Kopfleiste ohne React: Häkchen, Überschrift und Reihenfolge der Karte „Elektrik", Schilder des Wärmebilds.
//   npx tsx tests/uiKopf.ts
import { importKicadPcb } from '../src/core/kicad/importPcb'
import { demoKicadPcb } from '../src/core/demo'
import { netElectrics, type NetElectrics } from '../src/core/current/overview'
import { emptyBoard } from '../src/core/schematic/toBoard'
import { runDrc } from '../src/core/drc'
import { stepCounts } from '../src/renderer/src/statusJob'
import { needText, ampText, boardLine, electricHead, electricOrder, firstNets, riseText, voltText } from '../src/renderer/src/electricText'
import { hottestPart, tagList, worstPart } from '../src/renderer/src/heatText'
import type { Board } from '../src/core/model'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FAIL '} ${m}`); if (!c) failed++ }
const demo = importKicadPcb(demoKicadPcb(), 'Demo'), mark = (b: Board, id: string) => stepCounts(b).marks.find(m => m.id === id)!

ok(mark(demo, 'conn').state === 'ok' && !mark(demo, 'conn').rows.length, 'Demo: Verbindungen geprüft, ohne Befund')
const cut: Board = { ...demo, tracks: demo.tracks.filter(t => demo.nets[t.net] !== '/+12V' && demo.nets[t.net] !== '+12V') }, c = mark(cut, 'conn')
ok(c.state === 'bad' && c.errors > 0 && !!c.rows[0].at, `aufgetrennt: ${c.text}, mit Ort`)
ok(mark({ ...demo, tracks: [], vias: [], zones: [] }, 'conn').state === 'open', 'nichts verlegt ist „offen“, nicht „in Ordnung“ und kein Fehler')
ok(mark({ ...demo, nets: [''], footprints: demo.footprints.map(f => ({ ...f, pads: f.pads.map(p => ({ ...p, net: 0 })) })), tracks: demo.tracks.map(t => ({ ...t, net: 0 })), zones: [], vias: [] }, 'conn').state === 'open', 'ohne Netze lässt sich nichts prüfen')
ok(stepCounts(emptyBoard('leer', 50, 40)).marks.every(m => m.state !== 'ok'), 'leerer Entwurf: kein grünes Häkchen')
for (const b of [demo, cut]) { const s = stepCounts(b), n = (x: string) => s.marks.reduce((k, m) => k + (x === 'e' ? m.errors : m.warns), 0), v = runDrc(b).violations.length
  ok(n('e') + n('w') === v + s.review[0] + s.review[1] + s.dfm[0] + s.dfm[1], `jeder Befund steht in genau einem Häkchen (${v} Regelprüfung)`) }
const part = stepCounts(demo).marks.find(m => m.unknown > 0)
ok(!!part && part.state !== 'ok', 'unvollständige Prüfung ist nie grün')

const net = (o: Partial<NetElectrics> & { a?: number }): NetElectrics => ({ net: 1, name: 'N', cls: '', pads: 2, power: false, current: o.a === undefined ? { from: 'unknown', trust: 'fehlt' } : { amps: o.a, from: 'net', trust: 'eingabe' }, solved: false, areas: [], vias: { n: 0 }, open: 0, state: 'ok', why: '', basis: { method: '' }, ...o } as unknown as NetElectrics)
const hot = net({ name: 'heiß', a: 5, state: 'fail', rise: { k: 40, from: 'IPC-2221', bound: false, at: { x: 0, y: 0 } } }), good = net({ name: 'gut', a: 1, rise: { k: 2, from: 'IPC-2221', bound: true, at: { x: 0, y: 0 } } })
ok(electricHead([good]).title === 'Nichts zu beheben' && electricHead([good]).tone === 'ok', 'alles bewertet: Nichts zu beheben')
ok(electricHead([hot, { ...hot }, good]).title === '2 Netze werden zu warm', '2 Netze werden zu warm')
ok(electricHead([{ ...hot, state: 'warn' }]).title === '1 Netz könnte zu warm werden', 'nur als Obergrenze zu warm: „könnte“')
ok(electricHead([net({ state: 'fail', a: 1, open: 1 })]).title === '1 Netz prüfen', 'anderer Grund: prüfen')
const blind = [1, 2, 3, 4, 5].map(k => net({ name: 'V' + k, power: true, state: 'unknown' }))
ok(electricHead([...blind, good]).title === 'Strom für 5 Versorgungsnetze unbekannt' && electricHead([...blind, good]).tone === 'open', 'Strom für 5 Versorgungsnetze unbekannt')
ok(electricHead([good, net({ state: 'unknown' })]).tone === 'open' && !/Nichts/.test(electricHead([good, net({ state: 'unknown' })]).title), 'ein Netz ohne Strom: nicht „Nichts zu beheben“')
ok(electricHead([net({ pads: 1, state: 'unknown' }), good]).tone === 'ok', 'Netze mit einem Anschluss zählen nicht')
const pair = (o: object) => ({ name: 'USB', p: 'a', n: 'b', nets: [1, 2], suggested: false, state: 'warn', why: '', target: { ohm: 90, tol: 0.15 }, z: { ohm: 155, basis: { lo: 140, hi: 169 } }, ...o }) as never
ok(electricHead([good], 10, [pair({})]).title === '1 Differenzpaar prüfen' && electricHead([good], 10, [pair({})]).tone === 'warn', 'Ströme gut, Paar daneben: nicht „Nichts zu beheben“')
ok(/zu warm$/.test(electricHead([hot], 10, [pair({})]).title) && /1 Differenzpaar prüfen/.test(electricHead([hot], 10, [pair({})]).note!), 'Netz zu warm geht vor, das Paar steht dabei')
ok(electricHead([good], 10, [pair({ z: undefined, state: 'unknown' })]).tone === 'open' && electricHead([good], 10, null).tone === 'open', 'Paar ohne Impedanz oder nicht gerechnet: offen')
ok(electricHead([good], 10, [pair({ state: 'ok', z: { ohm: 91, basis: { lo: 85, hi: 97 } } })]).tone === 'ok', 'Paar im Ziel: Nichts zu beheben')
ok(electricOrder([net({ name: 'sig', state: 'unknown' }), good, blind[0], hot]).map(n => n.name).join() === 'heiß,gut,V1,sig', 'Reihenfolge: Befund, bekannt, Versorgung, Rest')
ok(firstNets(Array.from({ length: 12 }, () => hot)).length === 12 && firstNets([hot, good, ...blind, ...blind]).length === 7, 'Befunde stehen immer alle da, sonst sieben Zeilen')
ok(ampText(0.0042) === '4,2 mA' && ampText(6.5) === '6,5 A' && voltText(0.019) === '19 mV' && voltText(0.0042) === '4,2 mV' && riseText(4.23) === '+4,2 K' && riseText(3, true) === '≤ +3,0 K', 'Zahlen mit Komma und Einheit')
ok(riseText(953, true) === 'bis über 100 K' && riseText(953) === '> 100 K', 'jenseits der Kurven steht keine genaue Zahl')
ok(/^2 Lagen · Kupfer 35 µm · Massefläche unten$/.test(boardLine(demo)), boardLine(demo))
ok(electricHead(netElectrics(demo, { impedance: false }).nets).tone === 'open', 'Demo ohne Ströme: unbekannt')

const P = (ref: string, t: number, tMax = 150) => ({ ref, steadyJunction: t, tMax, junction: Float32Array.from([25, t / 2]), basis: { lo: t - 5, hi: t + 5 } }) as never
const res = { ambientEff: 25, parts: [P('R1', 27), P('Q1', 136), P('U1', 80), P('U2', 26), P('D1', 160)] }
ok(hottestPart(res)!.ref === 'D1' && tagList(res, null).map(t => t.text).join() === 'D1 · 160 °C,Q1 · 136 °C,U1 · 80 °C', 'Schilder: heißestes zuerst, kaum warme ohne Schild')
ok(tagList(res, null)[0].tone === 'error' && tagList(res, null)[1].tone === 'warn' && tagList(res, null)[2].tone === 'neutral', 'Farbe nach dem Urteil der Tabelle')
ok(tagList(res, 1)[0].text === 'D1 · 80 °C' && tagList(res, 0).map(t => t.ref).join() === 'D1,Q1,U1', 'im Verlauf: Temperatur des Bildes, gleiche Auswahl')

ok(worstPart({ parts: [P('Q1', 152, 175), P('U2', 144, 125), P('U1', 130, 125)] })!.ref === 'U2' && !worstPart({ parts: [P('Q1', 152, 175)] }), 'zu heiß ist, wer am weitesten über der eigenen Grenze liegt, nicht wer am wärmsten ist')

{
  // Abhilfe zur schwächsten Bahn. Von Hand: IPC-2221, außen k = 0,048, 10 K, 35 µm: 3 A brauchen A = (3 / (0,048·10^0,44))^(1/0,725) = 74,5 mil² = 1,37 mm
  const cap = 0.048 * 10 ** 0.44 * ((0.25 / 0.0254) * (0.035 / 0.0254)) ** 0.725, n = (amps: number | undefined, solved = false) => ({ current: { amps, from: 'net', trust: 'eingabe' }, narrow: { i: 0, w: 0.25, t: 0.035, layer: 'F.Cu', at: { x: 0, y: 0 }, cap, neck: false }, solved }) as unknown as Parameters<typeof needText>[0]
  const need = Number(/mindestens ([\d,]+) mm/.exec(needText(n(3), 10))?.[1].replace(',', '.'))
  ok(Math.abs(need - 1.37) < 0.02, `nötige Breite für 3 A: ${need} mm`)
  ok(needText(n(0.5), 10) === '' && needText(n(undefined), 10) === '' && needText(n(3, true), 10) === '', 'keine Breite, wenn die Bahn reicht, der Strom unbekannt oder die Verteilung gerechnet ist')
}

console.log(failed ? `${failed} FEHLER` : 'Alle Prüfungen bestanden')
process.exit(failed ? 1 : 0)
