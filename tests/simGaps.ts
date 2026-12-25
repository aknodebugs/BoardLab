// Gemeinsame Bausteine beider Simulationen: Teiler einstellbarer Regler, Auf-/Abwärtswandler, Werte an Bauteilen, GPIO aus dem Pinnamen,
// Rückregelung des AP2112, schwache Senke des LM358, Schrittgrenze, gleiche Zahlen in core/sim und core/circuit.   npx tsx tests/simGaps.ts
import { buildCircuit, emptyConfig, simulateBoard, type CircuitConfig } from '../src/core/circuit/build'
import { partOhm, parseOhm } from '../src/core/circuit/values'
import { parseOhms } from '../src/core/export/passiveValues'
import { quantities } from '../src/core/export/partSpec'
import { netVoltages } from '../src/core/review/voltages'
import { vrefOf } from '../src/core/sim/models'
import { runSim } from '../src/core/sim/run'
import { stepLimit } from '../src/core/sim/engine'
import { operatingPoint, prepare, runTraces, type SimSetup } from '../src/core/sim/service'
import { squareWave } from '../src/core/sim/netlist'
import type { Board, Footprint } from '../src/core/model'
import type { PkgInfo, PkgKind } from '../src/core/packages'

let fails = 0
const ok = (c: boolean, m: string) => { console.log((c ? '  ok   ' : ' FEHLER ') + m); if (!c) fails++ }
const near = (a: number | undefined, b: number, rel: number, m: string) => ok(a !== undefined && Math.abs(a - b) <= rel * Math.abs(b), `${m}: ${a === undefined ? 'fehlt' : +a.toPrecision(5)} (soll ${+b.toPrecision(5)})`)
type P = [ref: string, value: string, lib: string, kind: PkgKind, pads: string]
/** pads: „1:PINNAME=NETZ“, Pinname (Pad.pin) nach Bedarf */
function mk(parts: P[]): { board: Board; pkgs: Map<string, PkgInfo> } {
  const nets = [''], id = (n: string) => { if (!n || n === '-') return 0; const i = nets.indexOf(n); return i < 0 ? nets.push(n) - 1 : i }
  const footprints = parts.map(([ref, value, lib, , pads]) => ({ ref, value, lib, props: {}, dnp: false, graphics: [], localGraphics: [], texts: [], models: [], at: { x: 0, y: 0 }, rot: 0, side: 'top',
    pads: pads.split(' ').map((t, i) => { const [k, net] = t.split('='), [num, pin] = k.split(':'); return { num, ...(pin ? { pin } : {}), type: 'smd', shape: 'rect', net: id(net), at: { x: i, y: 0 }, local: { x: i, y: 0 }, rot: 0, size: { x: 1, y: 1 }, layers: ['F.Cu'] } }) })) as unknown as Footprint[]
  const board = { name: 'T', source: 'kicad', thickness: 1.6, copperLayers: ['F.Cu', 'B.Cu'], copperThickness: {}, outline: [], bbox: { minX: 0, minY: 0, maxX: 9, maxY: 9 }, graphics: [], texts: [], tracks: [], vias: [], zones: [], footprints, nets } as unknown as Board
  return { board, pkgs: new Map(parts.map(([ref, , , kind]) => [ref, { kind, cx: 0, cy: 0, l: 2, w: 1, h: 1, theta: 100, label: kind } as PkgInfo])) }
}
const src = (o: Record<string, number>): CircuitConfig => ({ ...emptyConfig(), ext: Object.fromEntries(Object.entries(o).map(([n, value]) => [n, { role: 'source' as const, value }])) })
/** dieselbe Schaltung in beiden Simulationen: Spannung am Netz und Strom des Bauteils */
function both(parts: P[], feed: Record<string, number>) {
  const m = mk(parts), a = prepare(m.board, { sources: Object.entries(feed).map(([net, v]) => ({ net, v })) } as SimSetup), op = operatingPoint(a.tr.netlist, a.tr.open), b = simulateBoard(m.board, m.pkgs, {}, src(feed), 0.02), last = (y: ArrayLike<number>) => y[y.length - 1]
  return { m, tr: a.tr, built: b.built, va: (n: string) => op.nets.find(x => x.net === n)?.volts, vb: (n: string) => last(b.result.v[b.built.netNode.get(n)!]), ia: (r: string) => Math.abs(op.currents.find(x => x.ref === r)?.amps ?? NaN), ib: (r: string) => Math.abs(last(b.result.i[b.built.parts.find(p => p.ref === r)!.elems[0]])) }
}
const J = (net: string): P => ['J1', 'Klemme', 'Terminal', 'terminal', `1=${net} 2=GND`]
const R = (ref: string, v: string, a: string, b: string): P => [ref, v, 'R_0603', 'chipR', `1=${a} 2=${b}`]

// ---------- Einstellbare Regler ----------
{
  // LM317 (TI SLVS044): U = 1,25·(1 + R2/R1) + 50 µA·R2 mit R1 240 Ω, R2 720 Ω = 5,036 V
  const lm: P[] = [J('+12V'), ['U1', 'LM317', 'TO-220', 'to220', '1:ADJ=ADJ1 2:OUT=OUT1 3:IN=+12V'], R('R1', '240', 'OUT1', 'ADJ1'), R('R2', '720R', 'ADJ1', 'GND'), R('R3', '100R', 'OUT1', 'GND')], want = 1.25 * 4 + 50e-6 * 720, x = both(lm, { '+12V': 12 })
  near([...netVoltages(x.m.board)].find(([n]) => x.m.board.nets[n] === 'OUT1')?.[1].v, want, 1e-6, 'LM317: Spannungsverfolgung liest den Teiler am ADJ-Pin')
  near(x.va('OUT1'), want, 0.002, 'LM317: Prüfstand'); near(x.vb('OUT1'), want, 0.002, 'LM317: Firmware-Simulation')
  ok(/5,04 V aus dem Teiler/.test(x.tr.parts.find(p => p.ref === 'U1')?.est?.vset ?? ''), 'LM317: der genannte Sollwert ist die wirkliche Spannung (Teiler nicht vertauscht)')
  // LM2596-ADJ (SNVS124G): 1,23·(1 + 3,3k/1k) = 5,289 V; ein Netzname +3V3 am Ausgang passt nicht dazu
  const sw = (out: string): P[] => [J('+12V'), ['U1', 'LM2596S-ADJ', 'TO-263-5', 'dpak', '1:VIN=+12V 2:OUT=SWN 3:GND=GND 4:FB=FBN 5:ON=GND'], ['L1', '33uH', 'L', 'chipL', `1=SWN 2=${out}`], ['D1', 'SS34', 'D_SMA', 'diode', 'K=SWN A=GND'], R('R1', '3k3', out, 'FBN'), R('R2', '1k', 'FBN', 'GND'), R('R3', '100R', out, 'GND')]
  const y = both(sw('VO'), { '+12V': 12 })
  near([...netVoltages(y.m.board)].find(([n]) => y.m.board.nets[n] === 'VO')?.[1].v, 1.23 * 4.3, 1e-6, 'LM2596-ADJ: Spannungsverfolgung'); near(y.va('VO'), 1.23 * 4.3, 0.002, 'LM2596-ADJ: Prüfstand'); near(y.vb('VO'), 1.23 * 4.3, 0.002, 'LM2596-ADJ: Firmware-Simulation')
  ok(both(sw('+3V3'), { '+12V': 12 }).built.warnings.some(w => /Rückführteiler stellt 5,289 V ein/.test(w)), 'Teiler und Netzname widersprechen sich: Hinweis')
  // Unlesbarer Widerstand im Teiler: kein geratener Wert
  const bad = sw('VO').map((p): P => p[0] === 'R2' ? ['R2', '285', p[2], p[3], p[4]] : p), nb = mk(bad)
  ok(![...netVoltages(nb.board)].some(([n]) => nb.board.nets[n] === 'VO'), 'Teiler mit mehrdeutigem Wert „285“: Ausgangsspannung bleibt offen')
  ok(vrefOf('LM317T')?.typ === 1.25 && vrefOf('LM317T')?.trust === 'datenblatt' && vrefOf('MP1584EN')?.trust === 'richtwert' && vrefOf('TPS54360BDDA')?.min === 0.792 && !vrefOf('AP2112K-3.3'), 'eine Tabelle der Referenzspannungen mit Fundstelle')
}
// ---------- Auf-/Abwärtswandler: Eingang über und unter dem Ausgang ----------
for (const vin of [2.5, 5]) {
  const x = both([J('VBAT'), ['U1', 'TPS63031DSKR', 'WSON-10', 'qfn', '1:VOUT=VO 2:L2=LB 3:GND=GND 4:L1=LA 5:VIN=VBAT 6:EN=VBAT 7:PS=GND 8:VINA=VBAT 9:GND=GND 10:FB=VO'], ['L1', '1.5uH', 'L', 'chipL', '1=LA 2=LB'], R('R1', '33R', 'VO', 'GND')], { VBAT: vin })
  near(x.vb('VO'), 3.3, 0.005, `TPS63031 an ${vin} V: Firmware-Simulation`); near(x.va('VO'), 3.3, 0.005, `TPS63031 an ${vin} V: Prüfstand`)
  const p = x.built.parts.find(q => q.ref === 'U1')!
  ok(/^Auf-\/Abwärtswandler/.test(p.model) && !x.built.warnings.some(w => /passen nicht zu/.test(w)), `eigene Bauart, keine falsche Warnung: ${p.model}`)
}
// ---------- Werte an Bauteilen ----------
{
  ok(partOhm('103') === 1e4 && partOhm('472') === 4700 && partOhm('1002') === 1e4 && partOhm('499') === 499 && partOhm('330') === 330, 'Aufdruck am Widerstand: 103 = 10 kΩ, 472 = 4,7 kΩ, 1002 = 10 kΩ; 499 und 330 sind Ohm')
  ok(partOhm('285') === undefined && partOhm('104') === undefined && partOhm('475') === 475, '„285“ und „104“ bleiben mehrdeutig, 475 (Reihe E96) sind Ohm')
  ok(parseOhms('103') === 103 && parseOhms('285') === 285 && parseOhm('103') === undefined, 'eingetippt sind 103 und 285 Ohm gemeint')
  ok(quantities('1/4W 5%', 'W')[0]?.v === 0.25 && quantities('0603 1/10 W', 'W')[0]?.v === 0.1, 'Belastbarkeit „1/4W“ in der Bauteilbeschreibung')
}
// ---------- GPIO ----------
{
  const g = (value: string, lib: string, pads: string) => Object.fromEntries(buildCircuit(...((m => [m.board, m.pkgs, {}, emptyConfig()]) (mk([['U1', value, lib, 'qfn', pads], J('+3V3')])) as unknown as Parameters<typeof buildCircuit>)).pins.map(p => [p.pad, p.gpio]))
  const a = g('RP2040', 'QFN-56', '1=+3V3 57=GND 6:GPIO4=A 7:GPIO5=B 24:SWCLK=C'); ok(a['6'] === 4 && a['7'] === 5 && a['24'] === undefined, 'RP2040: GPIO aus dem Pinnamen, SWCLK ohne Nummer')
  const b = g('RP2040', 'QFN-56', '1=+3V3 57=GND 6=A 24=C'); ok(b['6'] === undefined && b['24'] === undefined, 'Chip ohne Pinnamen: Zuordnung leer statt Gehäusenummer')
  const c = g('ESP32-C3 SuperMini', 'Modul', '5V=- GND=GND 3V3=+3V3 4=A IO7=B'); ok(c['4'] === 4 && c['IO7'] === 7, 'Modul mit beschrifteten Pads: Nummer am Pad ist der GPIO')
}
// ---------- AP2112: Rückregelung (Diodes DS39724: 50 mA bei 0 V, 0,8 A bei voller Spannung, geradlinig) ----------
{
  const run = (r: string) => both([J('+5V'), ['U1', 'AP2112K-3.3', 'SOT-23-5', 'gullwing', '1:VIN=+5V 2:GND=GND 3:EN=+5V 4:NC=- 5:VOUT=+3V3'], R('R1', r, '+3V3', 'GND')], { '+5V': 5 })
  near(run('0.01R').ia('U1'), 0.05, 0.01, 'Kurzschluss mit 10 mΩ')
  // Schnitt der Geraden I = 0,05 + 0,75·U/3,3 mit I = U/3 Ω
  near(run('3R').va('+3V3'), 0.05 / (1 / 3 - 0.75 / 3.3), 0.002, 'überlastet mit 3 Ω'); near(run('6R8').va('+3V3'), 3.3, 0.002, 'Last 0,49 A: regelt')
}
// ---------- LM358 nahe Masse: Senke 30 µA unter 0,6 V, darüber 1/60 A/V (TI SLOS068, Tabelle und Abb. 5-47) ----------
{
  const v = (r: string) => both([J('+12V'), ['U1', 'LM358', 'SOIC-8', 'gullwing', '1=OUT 2=OUT 3=IN 4=GND 5=GND 6=O2 7=O2 8=+12V'], ['J2', 'X', 'Terminal', 'terminal', '1=IN 2=+5V'], R('R1', r, '+5V', 'OUT')], { '+12V': 12, '+5V': 5, IN: 0.1 }).va('OUT')
  near(v('1M'), 0.1, 0.01, 'Folger mit 0,1 V, 4,9 µA von oben: folgt'); ok(v('10k')! > 0.6 && v('10k')! < 0.75, `mit 0,44 mA von oben bleibt er bei ${v('10k')!.toFixed(3)} V stehen (Abb. 5-47: 0,7 V)`)
  near(v('1k'), (5e-3 - 30e-6 + 0.6 / 60) / (1e-3 + 1 / 60), 0.002, 'mit 4,2 mA von oben')
}
// ---------- Rückregelung und schwache Senke: Rust-Kern bitgleich mit TypeScript, auch im Zeitverlauf ----------
{
  const m = mk([['U1', 'AP2112K-3.3', 'SOT-23-5', 'gullwing', '1:VIN=+5V 2:GND=GND 3:EN=+5V 4:NC=- 5:VOUT=+3V3'], R('R1', '3R', '+3V3', 'GND'), ['C1', '10uF', 'C_0805', 'chipC', '1=+3V3 2=GND'], ['U2', 'LM358', 'SOIC-8', 'gullwing', '1=OUT 2=OUT 3=IN 4=GND 5=GND 6=O2 7=O2 8=+5V'], R('R2', '4k7', '+5V', 'OUT')])
  const nl = prepare(m.board, { sources: [{ net: '+5V', v: 5 }, { net: 'IN', v: 0, wave: squareWave(0, 1.5, 200, 0.5) } as never] }).tr.netlist, all = nl.nodes.map((_, i) => i)
  for (const o of [{ tstop: 0 }, { tstop: 0.02 }, { tstop: 0.02, uic: true }]) { const a = runSim(nl, o, all), b = runSim(nl, o, all, false); ok(a.status === 0 && a.t.length === b.t.length && a.data.every((x, i) => x === b.data[i]), `${o.tstop ? o.uic ? 'Einschalten' : 'Zeitverlauf' : 'Arbeitspunkt'}: ${a.t.length} Zeitpunkte gleich (${a.engine}/${b.engine})`) }
}
// ---------- Schrittgrenze: 1 kHz mit Gate-Kapazitäten über 100 Takte ----------
{
  const m = mk([['Q1', 'IRLML6344', 'SOT-23', 'gullwing', '1:G=G 2:S=GND 3:D=D'], R('R1', '100R', 'PWM', 'G'), R('R2', '33R', '+12V', 'D')]), nl = prepare(m.board, { sources: [{ net: '+12V', v: 12 }, { net: 'PWM', v: 0, rs: 30, wave: squareWave(0, 3.3, 1000, 0.4) } as never] }).tr.netlist
  const t = runTraces(nl, [{ kind: 'v', net: 'D' }], { tstop: 0.1 }), s = runTraces(nl, [{ kind: 'v', net: 'D' }], { tstop: 0.1, maxSteps: 50000 })
  ok(t.status === 0 && t.conv.steps > 50000 && Math.abs(t.stats[0].mean - 7.2) < 0.02, `100 Takte laufen durch (${t.conv.steps} Schritte), Mittelwert ${t.stats[0].mean.toFixed(3)} V`)
  ok(s.status === 3 && /Abhilfe: Zeitbereich verkürzen/.test(s.notes[0]) && s.traces[0].y.every((y, i) => y === t.traces[0].y[i]), 'mit der alten Grenze: Meldung mit Abhilfe, der Verlauf bis dahin ist derselbe')
  ok(stepLimit(200, 1) === 50000 && stepLimit(6, 1) === 400000 && stepLimit(6, 80) === 100000, 'Grenze nach Netzgröße und Zahl der Messorte')
}
// ---------- Beide Simulationen: Controller ohne Pinnamen, Transistor außerhalb der Teileliste, Sensor als Verbraucher ----------
{
  const x = both([J('+5V'), ['U1', 'AMS1117-3.3', 'SOT-223', 'gullwing', '1=GND 2=+3V3 3=+5V'], ['U2', 'STM32F103C8T6', 'LQFP-48', 'qfn', '1=+3V3 8=GND 20=BOOT'], ['Q1', 'MPSA42', 'TO-92', 'to92', '1:E=GND 2:B=B 3:C=C'], R('R1', '10k', '+3V3', 'B'), R('R2', '1k', '+5V', 'C')], { '+5V': 5 })
  near(x.ib('U2'), x.ia('U2'), 0.001, 'Versorgungsstrom des Controllers gleich'); near(x.ib('U1'), x.ia('U1'), 0.02, 'Reglerstrom gleich')
  near(x.vb('C'), x.va('C')!, 0.02, 'Kollektorspannung des MPSA42 gleich'); ok(x.built.parts.find(p => p.ref === 'Q1')?.status === 'assumed', 'Typ außerhalb der Teileliste bleibt als Annahme gekennzeichnet')
  const q = buildCircuit(...((m => [m.board, m.pkgs, {}, emptyConfig()]) (mk([J('+5V'), ['Q1', 'XYZ', 'SOT-23', 'gullwing', '1=A 2=GND 3=B']])) as unknown as Parameters<typeof buildCircuit>))
  ok(q.parts.find(p => p.ref === 'Q1')?.status === 'none', 'unbekannter Typ ohne Pinnamen wird nicht geraten')
}
console.log(fails ? `\n${fails} Test(s) fehlgeschlagen` : '\nAlle Tests bestanden')
process.exit(fails ? 1 : 0)
