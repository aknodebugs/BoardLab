// Oberfläche: Bereich und Herkunft eines Rechenwerts in Worten, offene Fragen aus mehreren Ergebnissen, Urteil je Bauteil,
// Temperatur je Ebene und Rechenzeit der Wärme.
//   npx tsx tests/uiBasis.ts
import { askOf, collectQuestions, rangeShort, rangeText, sortInputs, trustMark } from '../src/renderer/src/basisText'
import { planeCount, planeTemps, runTimeText, thermalWork, tjState } from '../src/renderer/src/thermalText'
import type { Basis, Input } from '../src/core/calc/basis'
import { defaultThermalSettings, simulateThermal } from '../src/core/thermal/solver'
import { simulateCurrent, defaultCurrentSettings } from '../src/core/current/solver'
import { setStackup } from '../src/core/stackup'
import { setLayerCount } from '../src/core/edit/layers'
import { emptyBoard } from '../src/core/schematic/toBoard'
import type { Board, Footprint } from '../src/core/model'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const eq = (a: unknown, b: unknown, msg: string) => ok(a === b, `${msg}${a === b ? '' : ` – ist „${a}", soll „${b}"`}`)

console.log('Bereich in Worten')
eq(rangeText({ lo: 121.2, hi: 151.8 }, { unit: '°C' }), 'zwischen 121 und 152 °C', 'Bereich mit Einheit')
eq(rangeText({ lo: 0.0104, hi: 0.0156 }, { unit: 'mV', scale: 1000, digits: 1 }), 'zwischen 10,4 und 15,6 mV', 'umgerechnet, Dezimalkomma')
eq(rangeText({}, { unit: '°C' }), 'Bereich nicht bekannt', 'ohne Bereich steht das da')
eq(rangeText(undefined, { unit: '°C' }), 'Bereich nicht bekannt', 'ohne Angaben ebenso')
eq(rangeText({ lo: NaN, hi: Infinity }, { unit: '°C' }), 'Bereich nicht bekannt', 'NaN und unendlich sind kein Bereich')
eq(rangeText({ hi: 90 }, { unit: '°C' }), 'höchstens 90 °C', 'nur oben begrenzt')
eq(rangeText({ lo: 49.98, hi: 50.02 }, { unit: 'Ω' }), 'Abweichung unter 1 Ω', 'enger als die Anzeige')
eq(rangeShort({ lo: 121.2, hi: 151.8 }), '121–152', 'kurz für Tabellen'); eq(rangeShort({ lo: 3 }), '', 'kurz: halb bekannt bleibt leer')

console.log('Herkunft')
const inp = (name: string, trust: Input['trust'], more: Partial<Input> = {}): Input => ({ name, value: trust === 'fehlt' ? '' : '1', trust, ...more })
const b = (...inputs: Input[]): Basis => ({ method: 'm', inputs })
eq(trustMark(b(inp('a', 'norm'), inp('b', 'fehlt'), inp('c', 'geschaetzt'))).text, '1 Angabe fehlt', 'Fehlendes geht vor')
eq(trustMark(b(inp('a', 'geschaetzt'), inp('c', 'geschaetzt'))).text, '2 geschätzt', 'Geschätztes wird gezählt')
eq(trustMark(b(inp('a', 'platine'), inp('c', 'richtwert'))).tone, 'info', 'Richtwerte')
eq(trustMark({ ...b(inp('a', 'platine'), inp('c', 'eingabe')), lo: 1, hi: 2 }).text, 'belegt', 'alles belegt')
ok(trustMark(b(inp('a', 'platine'))).tone !== 'ok', 'Eingaben sicher, Bereich unbekannt: nicht grün')
ok(trustMark({ method: 'm' }).tone !== 'ok', 'ohne genannte Eingaben nie „belegt"')
eq(sortInputs([inp('a', 'platine'), inp('b', 'geschaetzt'), inp('c', 'fehlt'), inp('d', 'geschaetzt')]).map(i => i.name).join(''), 'cbda', 'Unsicheres zuerst, sonst Reihenfolge der Rechnung')

console.log('Offene Fragen')
const q = collectQuestions([b(inp('Abstand der Kupferlagen', 'richtwert', { ask: 'Welcher Aufbau?' })), undefined, b(inp('Lagenaufbau', 'geschaetzt', { ask: 'Welcher Aufbau wird bestellt?' }), inp('Kupferdicke', 'platine'), inp('RθJB', 'geschaetzt', { ref: 'U1', ask: 'Wert?' }), inp('RθJB', 'geschaetzt', { ref: 'U2', ask: 'Wert?' }))])
eq(q.map(x => x.id).join(' '), 'aufbau rth:U1 rth:U2', 'gleiche Angabe aus zwei Rechnungen nur einmal, je Bauteil getrennt')
eq(q[0].input.ask, 'Welcher Aufbau wird bestellt?', 'die ausführlichere Frage bleibt')
eq(askOf(inp('Verlustleistung U7', 'fehlt', { ref: 'U7' })).kind, 'leistung', 'fehlende Leistung')

console.log('Urteil je Bauteil')
const T = (steadyJunction: number, tMax: number, hi?: number) => tjState({ steadyJunction, tMax, basis: hi === undefined ? undefined : { method: '', lo: 0, hi } })
eq(T(130, 125, 160).text, 'zu heiß', 'über der Grenze')
eq(T(95, 125, 131).cls, 'warn', 'Wert mit Reserve, aber der Bereich reicht über die Grenze')
eq(T(110, 125, 118).cls, 'warn', 'weniger als 20 K Reserve')
eq(T(60, 125, 75).cls, 'ok', 'auch die obere Grenze liegt darunter')
{ const m = tjState({ steadyJunction: 60, tMax: 125, basis: { method: '', lo: 0, hi: 75 } }, 3); ok(m.cls === 'info' && m.text === 'bisher ok' && /3 Bauteile/.test(m.why), 'fehlende Leistungen: „bisher ok" statt „ok"') }
ok(T(60, 125).cls !== 'ok' && T(60, 125).text === 'ungenau', 'ohne Bereich nie „ok"')

// ---------- gegen die echten Rechnungen: Namen der Eingaben und Ebenen müssen zu dieser Datei passen ----------
console.log('Zusammenspiel mit den Rechnungen')
const part = (ref: string, x: number, y: number, net = 1): Footprint => ({
  ref, value: 'X', lib: 'Test:X', at: { x, y }, rot: 0, side: 'top', graphics: [], localGraphics: [], texts: [], localTexts: [], models: [], props: {},
  pads: ['1', '2'].map((num, i) => ({ num, type: 'smd', shape: 'rect', at: { x: x + i * 2 - 1, y }, local: { x: i * 2 - 1, y: 0 }, rot: 0, size: { x: 1, y: 1.4 }, layers: ['F.Cu'], net: i === 0 ? net : 0 }))
} as unknown as Footprint)
const make = (n: number): Board => {
  const e = n === 2 ? emptyBoard('t') : setLayerCount(emptyBoard('t'), { n }).board, P = [{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 30 }, { x: 0, y: 30 }]
  return { ...e, stackup: undefined, nets: ['', 'VIN'], bbox: { minX: 0, minY: 0, maxX: 60, maxY: 30 }, outline: [P], footprints: [part('U1', 15, 15), part('J1', 45, 15)],
    tracks: [{ a: { x: 14, y: 15 }, b: { x: 44, y: 15 }, w: 1, layer: 'F.Cu', net: 1 }], vias: [{ at: { x: 30, y: 15 }, dia: 0.6, drill: 0.3, net: 1 }] } as unknown as Board
}
const set = { ...defaultThermalSettings, frames: 4, duration: 20, maxCells: 3000, cooling: 'forced' as const }
for (const n of [2, 4]) {
  const bd = make(n), r = simulateThermal(bd, [{ ref: 'U1', power: 0.5 }], set)
  const kinds = collectQuestions([r.basis]).map(x => x.kind)
  ok(kinds.includes('stroemung') && !kinds.includes('sonst'), `${n} Lagen: Frage nach der Luftrichtung hat ein Eingabefeld (${kinds.join(', ')})`)
  ok(kinds.includes('aufbau') === n > 2, `${n} Lagen: Frage nach dem Lagenaufbau ${n > 2 ? 'gestellt' : 'nicht nötig'}`)
  const p = planeTemps(r), top = p[0], bot = p[p.length - 1]
  ok(p.length === r.fields.length && Math.abs(Math.max(...p.map(x => x.max)) - r.steadyMax) < 1e-3, `${n} Lagen: höchste Ebene = höchste Temperatur der Platine (${r.steadyMax.toFixed(1)} °C)`)
  ok(top.name === 'Oberseite' && bot.name === 'Unterseite' && top.max > bot.max && top.mean > r.ambientEff, `${n} Lagen: Oberseite unter dem Bauteil wärmer als Unterseite`)
  const answered = simulateThermal(bd, [{ ref: 'U1', power: 0.5 }], { ...set, flowAxis: 'y' })
  ok(!collectQuestions([answered.basis]).some(x => x.kind === 'stroemung'), `${n} Lagen: mit Richtung wird nicht mehr gefragt`)
  ok(r.parts[0].basis?.hi !== undefined && r.parts[0].basis.hi > r.parts[0].steadyJunction, `${n} Lagen: Bauteil mit Bereich`)
}
const flat = simulateThermal(make(2), [{ ref: 'U1', power: 0.1 }], { ...set, model: '2d' })
ok(tjState(flat.parts[0]).cls !== 'ok', '2D-Modell: kein Bereich, also kein „ok"')
const four = make(4), cur = simulateCurrent(four, 'VIN', [{ ref: 'J1', pad: '1', role: 'source', current: 0 }, { ref: 'U1', pad: '1', role: 'load', current: 1 }], { ...defaultCurrentSettings, maxCells: 20000 })
eq(collectQuestions([cur.basis, simulateThermal(four, [{ ref: 'U1', power: 0.5 }], set).basis]).filter(x => x.kind === 'aufbau').length, 1, 'Strom und Wärme fragen den Lagenaufbau nur einmal')
eq(collectQuestions([simulateCurrent(setStackup(four, 'JLC04161H-7628').board, 'VIN', [{ ref: 'J1', pad: '1', role: 'source', current: 0 }, { ref: 'U1', pad: '1', role: 'load', current: 1 }], { ...defaultCurrentSettings, maxCells: 20000 }).basis]).length, 0, 'gewählter Aufbau: keine Frage mehr')

{ const lack = tjState({ steadyJunction: 85, tMax: 125, basis: { method: '', lo: 60, hi: 100 } }, 2), hot = tjState({ steadyJunction: 104, tMax: 125, basis: { method: '', lo: 90, hi: 128 } }, 1)
  ok(lack.text === 'warm' && /2 Bauteile fehlen/.test(lack.why) && /100 °C/.test(lack.why), 'über 70 °C: fehlende Leistungen und obere Grenze stehen dabei')
  ok(hot.cls === 'warn' && /ein Bauteil fehlt/.test(hot.why), '104 °C, Bereich bis 128 °C bei Grenze 125 °C: grenzwertig, nicht in Ordnung') }
for (const n of [2, 4]) { const r = simulateThermal(make(n), [{ ref: 'U1', power: 0.5 }], set); ok(new RegExp(`${planeCount(make(n), {})} Ebenen`).test(r.basis!.method), `${n} Lagen: Zahl der Ebenen wie im Löser (${planeCount(make(n), {})})`) }
console.log('Rechenzeit')
eq(planeCount(make(2), {}), 6, 'zwei Lagen, 1,6 mm: sechs Ebenen'); eq(planeCount({ ...make(2), thickness: 0.6 }, {}), 2, 'zwei Lagen, 0,6 mm: zwei Ebenen')
eq(planeCount(make(4), {}), 4, 'vier Lagen: vier Ebenen'); eq(planeCount(make(4), { model: '2d' }), 1, '2D: eine Ebene')
const w = thermalWork(make(2), defaultThermalSettings)
ok(w.cells > 20000 && w.cells < 46000, `Zellen wie im Löser: höchstens 45 000, nicht feiner als 0,25 mm (${Math.round(w.cells)})`)
ok(thermalWork(make(2), { ...defaultThermalSettings, duration: 3600 }).ns > 4 * w.ns, 'längere Dauer kostet mehr')
ok(/^etwa \d+ Sekunden · /.test(runTimeText({ cells: 45000, planes: 4, ns: 5e9 })), 'Text: ' + runTimeText({ cells: 45000, planes: 4, ns: 5e9 }))
eq(runTimeText({ cells: 45000, planes: 4, ns: 1e9 }), 'unter 2 Sekunden · 45 Tsd. Zellen in 4 Ebenen', 'kurze Läufe')

console.log(failed ? `\n${failed} FEHLER` : '\nalle Prüfungen ok')
process.exit(failed ? 1 : 0)
