// Oberfläche „Strom & Wärme": Verlustdaten je Bauteil im Projekt, Fragen je Bauteil, Zahlenfelder, Ausrichten des Wärmebilds,
// Messung gegen Rechnung im MCP-Werkzeug.
//   npx tsx tests/uiFlow.ts
import { emptyBoard } from '../src/core/schematic/toBoard'
import type { Board, Footprint, Pad } from '../src/core/model'
import { loadProject, saveProject } from '../src/core/edit/project'
import { classify } from '../src/core/packages'
import { autoPowers, type AutoPower } from '../src/core/thermal/autoPower'
import { cleanLoss, lossKeys, lossOf, setLoss, powerAssumptions } from '../src/core/thermal/partPower'
import { boardCorners, imageTransform } from '../src/core/thermal/measure'
import { thermalCompare } from '../src/mcp/checks3'
import { isPartQuestion, netAsks, OPEN_R, partQuestions } from '../src/renderer/src/partAsk'
import { CORNER_NAMES, deNum, parseDe } from '../src/renderer/src/numText'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }

const NETS = ['', '+12V', 'GND', 'LAST', 'GATE', 'SW']
const pad = (num: string, x: number, y: number, net: string): Pad => ({ num, type: 'smd', shape: 'rect', at: { x, y }, local: { x: x % 10, y: y % 10 }, rot: 0, size: { x: 1, y: 1 }, rratio: 0, layers: ['F.Cu'], net: NETS.indexOf(net) })
const fp = (ref: string, value: string, lib: string, x: number, pads: Pad[]): Footprint => ({ ref, value, lib, at: { x, y: 10 }, rot: 0, side: 'top', pads, graphics: [], localGraphics: [], texts: [], models: [], props: {}, attr: [] } as unknown as Footprint)
const mos = (ref: string, x: number) => fp(ref, 'AO3400A', 'Package_TO_SOT_SMD:SOT-23', x, [pad('1', x - 1, 11, 'GATE'), pad('2', x - 1, 9, 'GND'), pad('3', x + 1, 10, 'LAST')])
const base: Board = {
  ...emptyBoard('t'), nets: NETS, bbox: { minX: 0, minY: 0, maxX: 60, maxY: 20 }, outline: [[{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 20 }, { x: 0, y: 20 }]], thickness: 1.6, copperLayers: ['F.Cu', 'B.Cu'], copperThickness: { 'F.Cu': 0.035, 'B.Cu': 0.035 },
  footprints: [mos('Q1', 10), mos('Q2', 30), fp('L1', '10uH', 'Inductor_SMD:L_1210', 50, [pad('1', 48, 10, '+12V'), pad('2', 52, 10, 'SW')])]
}

console.log('Verlustdaten am Bauteil')
{
  const b = setLoss(base, ['Q1'], { fsw: 20, tr: 12, tf: 18 })
  ok(lossOf(b).Q1.fsw === 20 && !lossOf(b).Q2 && b.footprints[1] === base.footprints[1], 'nur das eine Bauteil ändert sich')
  ok(base.footprints[0].loss === undefined, 'der alte Stand bleibt für „Rückgängig" unverändert')
  ok(setLoss(b, ['Q1'], { fsw: 20 }) === b, 'gleicher Wert ist keine Änderung')
  const both = setLoss(b, ['Q1', 'Q2'], lossOf(b).Q1), gone = setLoss(b, ['Q1'], { fsw: undefined, tr: undefined, tf: undefined })
  ok(lossOf(both).Q2.tf === 18, 'für gleiche Bauteile in einem Schritt'); ok(!('loss' in gone.footprints[0]), 'alles gelöscht: das Feld verschwindet')
  const back = loadProject(saveProject(b))
  ok(JSON.stringify(lossOf(back)) === JSON.stringify(lossOf(b)), 'Speichern und Öffnen behält die Werte')
  ok(Object.keys(lossOf(loadProject(saveProject(base)))).length === 0, 'altes Projekt ohne Verlustdaten öffnet wie bisher')
  ok(cleanLoss({ fsw: -3, dcr: 'x', iq: NaN, efficiency: 88, unbekannt: 1, vds: 12 })?.vds === 12 && Object.keys(cleanLoss({ fsw: -3, dcr: 'x', iq: NaN, efficiency: 88, vds: 12 })!).length === 1, 'unmögliche und unlesbare Werte zählen nicht')
  ok(cleanLoss(undefined) === undefined && cleanLoss([]) === undefined && cleanLoss({ __proto__: { fsw: 5 } }) === undefined, 'nichts Lesbares ergibt nichts')
  ok(lossKeys(base.footprints[0], 'mosfet').main.join() === 'fsw,duty,tr,tf,vds' && lossKeys(base.footprints[2], 'other').main.join() === 'dcr' && !lossKeys(base.footprints[1], 'resistor').main.length, 'je Bauteilart nur die Felder, die gerechnet werden')
  // Schaltverluste nach Formel: ½ · U · I · (tr + tf) · f = ½ · 12 · 2 · 30 ns · 20 kHz = 7,2 mW
  const run = (x: Board) => autoPowers({ board: x, pkgs: new Map(x.footprints.map(f => [f.ref, classify(f)])), loss: lossOf(x), currents: new Map([[3, { current: 2, from: 'net' as const }]]), volts: new Map([[1, { v: 12, how: 'Netzname' }], [2, { v: 0, how: 'Masse' }], [3, { v: 12, how: 'Netzname' }]]) as never }).find(a => a.ref === 'Q1')!
  const one: Board = { ...base, footprints: [base.footprints[0]] }, still = run(setLoss(one, ['Q1'], { duty: 1 })), pwm = run(setLoss(one, ['Q1'], { duty: 1, fsw: 20, tr: 12, tf: 18, vds: 12 }))
  ok(still.w !== undefined && pwm.w !== undefined && Math.abs(pwm.w - still.w - 0.0072) < 1e-4, `eingetragene Schaltdaten kommen in der Verlustrechnung an: ${((pwm.w! - still.w!) * 1000).toFixed(2)} mW (Formel 7,2 mW)`)
}

console.log('Fragen je Bauteil')
{
  const ask = (name: string, ref: string, trust: 'fehlt' | 'geschaetzt' = 'fehlt') => ({ name: `${name} ${ref}`, value: '', trust, ref, ask: `${name}?` })
  const A = (ref: string, inputs: ReturnType<typeof ask>[], x: Partial<AutoPower> = {}): AutoPower => ({ ref, how: 'offen', note: 'Strom unbekannt', ...x, basis: { method: '', inputs, ...x.basis } })
  const F = (ref: string, value = '') => fp(ref, value, '', 0, [])
  const auto = [A('L1', [ask('Strom durch', 'L1'), ask('DCR', 'L1')]), A('Q3', [ask('Schaltfrequenz', 'Q3', 'geschaetzt')], { how: 'berechnet', w: 0.2, basis: { method: '', lo: 0.1, hi: 0.9, inputs: [ask('Schaltfrequenz', 'Q3', 'geschaetzt')] } }), A('U1', [ask('Ruhestrom', 'U1')], { how: 'berechnet', w: 0.1, basis: { method: '', lo: 0.1, hi: 0.15, inputs: [ask('Ruhestrom', 'U1')] } }),
    A('Q1', [ask('Rds(on)', 'Q1')]), A('Q2', [ask('Rds(on)', 'Q2')]), ...['R1', 'R2', 'R3', 'R4'].map(r => A(r, [ask('Strom durch', r)]))]
  const parts = [F('L1'), F('Q3', 'X'), F('U1', 'Y'), F('Q1', 'IRF1'), F('Q2', 'IRF1'), F('R1'), F('R2'), F('R3'), F('R4')], q = partQuestions(parts, auto, {})
  ok(q.map(x => x.refs.join('+')).join(' ') === 'Q1+Q2 L1 Q3 U1 R1+R2+R3+R4', `Fehlendes zuerst, dann der breiteste Bereich, viele Widerstände in einer Zeile (${q.map(x => x.refs.join('+')).join(' ')})`)
  const by = (r: string) => q.find(x => x.refs[0] === r)!
  ok(by('L1').loss.join() === 'dcr' && by('L1').watts, 'Spule: DCR oder gleich Leistung und Strom'); ok(by('Q3').loss.join() === 'fsw,tr,tf' && !by('Q3').watts, 'Schaltfrequenz fragt die Schaltzeiten gleich mit')
  ok(by('Q1').type.join() === 'rdsOn' && !by('Q1').watts && /Q1 und Q2/.test(by('Q1').input.ask!), 'gleiche Transistoren: ein Wert für den Typ'); ok(by('R1').input.name === OPEN_R && q.every(isPartQuestion), 'Widerstände gemeinsam')
  ok(!partQuestions(parts, auto, { L1: 0.1 }).some(x => x.refs[0] === 'L1'), 'eigener Wert beantwortet die Frage')
  ok(netAsks([A('U9', [{ ...ask('Strom', '+3V3'), net: '+3V3' }] as never), A('U8', [{ ...ask('Strom', '+3V3'), net: '+3V3' }] as never)]).length === 1, 'Strom eines Netzes wird einmal gefragt')
  const as = powerAssumptions({ U1: 0.1, U2: 0.2, U3: 1 }, { U3: 1 }, [{ ref: 'U1', how: 'typisch', note: '', w: 0.1 }, { ref: 'U2', how: 'simulation', note: '', w: 0.2 }, { ref: 'U3', how: 'typisch', note: '', w: 0.5 }])
  ok(as.length === 2 && /U1$/.test(as[0].name) && as[0].trust === 'geschaetzt' && /U2$/.test(as[1].name), 'Annahmen zum Bereich werden genannt, für eigene Werte nicht')
}

console.log('Zahlenfelder')
ok(deNum(1234.56, 9) === '1234,56' && parseDe(deNum(1234.56, 9)) === 1234.56, 'ab 1000 mm ohne Tausenderpunkt, hin und zurück gleich')
ok(parseDe('54,2') === 54.2 && parseDe(' .5 ') === 0.5 && parseDe('') === undefined && parseDe('1.234,5') === undefined && parseDe('54 °C') === undefined, 'keine Zahl bleibt keine Zahl')

console.log('Wärmebild ausrichten')
{
  const b = { ...base }, img = (side: 'top' | 'bottom', n: 2 | 4) => {
    // Bild 600 × 200 px, Platine füllt es genau: die Ecken heißen wie in der Anleitung
    const px: Record<string, { x: number; y: number }> = { 'oben links': { x: 0, y: 0 }, 'oben rechts': { x: 600, y: 0 }, 'unten rechts': { x: 600, y: 200 }, 'unten links': { x: 0, y: 200 } }
    return imageTransform(b, { name: '', data: '', w: 600, h: 200, side, pts: CORNER_NAMES[n].map(k => px[k]) })!
  }
  for (const side of ['top', 'bottom'] as const) for (const n of [2, 4] as const) {
    const p = img(side, n).toBoard({ x: 150, y: 50 }), x = side === 'top' ? 15 : 45
    ok(Math.abs(p.x - x) < 1e-6 && Math.abs(p.y - 5) < 1e-6, `${n} Ecken nach Anleitung, ${side === 'top' ? 'Oberseite' : 'Unterseite'}: Punkt liegt richtig (${p.x.toFixed(1)} / ${p.y.toFixed(1)})`)
  }
  ok(boardCorners(b, 'bottom')[0].x === 60 && CORNER_NAMES[4].length === 4, 'Ecken gelten in Blickrichtung: Ein Seitenwechsel braucht keine neuen Klicks')
}

console.log('MCP: Messung gegen Rechnung')
{
  const { out } = thermalCompare(base, { powers: { Q1: 0.4 }, points: [{ ref: 'Q1', temp_c: 60, ambient_c: 25, method: 'contact' }, { x: 40, y: 10, temp_c: 30, ambient_c: 25, surface: 'copper' }], calibrate: true })
  const o = out as { rows: Record<string, unknown>[]; board_max_c: { lo: number; hi: number }; powers_w: { ref: string }[]; calibration: { proposal: Record<string, { range?: number[] }> } }
  ok(o.rows[0].corrected_c === 60 && o.rows[0].uncertainty_k === 2.5 && typeof o.rows[0].fits === 'boolean', 'Thermoelement: Wert unverändert, ± 2,5 K (IEC 60584-1, Klasse 2)')
  ok(typeof o.rows[1].does_not_count === 'string', 'blankes Kupfer mit der Kamera zählt nicht, mit Grund'); ok(o.board_max_c.lo < o.board_max_c.hi && o.powers_w[0].ref === 'Q1', 'Bereich der Platine und Leistungen stehen dabei')
  ok(Object.values(o.calibration.proposal).some(p => Array.isArray(p.range)), 'Vorschlag mit Streuung')
}
if (failed) { console.log(`\n${failed} Prüfung(en) fehlgeschlagen`); process.exit(1) }
console.log('\nalles in Ordnung')
