// Steckverbinder im Messen-Tab (core/circuit/connectors + build): Pinrollen einer USB-C-Buchse aus den Pad-Namen,
// Rd an CC, USB-Standardbelegung, Vorgabe VBUS 5 V, Expertenmodus je Pin (Überschreibung vor Netz-Vorgabe,
// Konstantstromlast, Rechtecksignal, GND), Widerspruchswarnung und alte Speicherstände ohne connPins.
//   npx tsx tests/connectors.ts
import { buildCircuit, emptyConfig, simulateBoard, type CircuitConfig, type ConnPinCfg } from '../src/core/circuit/build'
import type { Board, Footprint } from '../src/core/model'
import type { PkgInfo, PkgKind } from '../src/core/packages'

let fails = 0
const ok = (c: boolean, m: string) => { console.log((c ? '  ok   ' : ' FEHLER ') + m); if (!c) fails++ }

const NETS = ['', 'GND', '$1N162', '$1N135', '$1N134', '$1N131', '$1N132', 'VBUS_5V', 'SIG', 'LOADN', 'OUT']
const net = (name: string) => { const i = NETS.indexOf(name); if (i < 0) throw new Error(name); return i }
/** Footprint mit Pads [Nummer, Netz] */
const fp = (ref: string, value: string, lib: string, pads: [string, string][]) =>
  ({ ref, value, lib, props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, graphics: [], localGraphics: [], texts: [], models: [], tht: false, at: { x: 0, y: 0 }, rot: 0, side: 'top',
    pads: pads.map(([num, n]) => ({ num, type: /^\d$/.test(num) && ref.startsWith('J1') ? 'thru' : 'smd', net: n ? net(n) : 0, at: { x: 0, y: 0 }, local: { x: 0, y: 0 }, rot: 0, size: { x: 1, y: 1 }, rratio: 0, layers: ['F.Cu'], shape: 'rect' })) }) as unknown as Footprint
const pk = (kind: PkgKind): PkgInfo => ({ kind, cx: 0, cy: 0, l: 2, w: 1, h: 1, theta: 100, label: kind })

function makeBoard(withR2 = true): { board: Board; pkgs: Map<string, PkgInfo> } {
  const parts: [Footprint, PkgInfo][] = [
    // USB-C-Buchse 16 Pins wie im EasyEDA-Projekt: kombinierte Pad-Namen A4B9, A1B12, Schirm 1/2
    [fp('J1', 'TYPE-C 16PFS', 'EasyEDA:USB-SMD_TYPE-C-16PFS', [['A1B12', 'GND'], ['B1A12', 'GND'], ['A4B9', '$1N162'], ['B4A9', '$1N162'], ['A5', '$1N135'], ['B5', '$1N134'],
      ['A6', '$1N131'], ['B6', '$1N131'], ['A7', '$1N132'], ['B7', '$1N132'], ['A8', ''], ['B8', ''], ['1', 'GND'], ['2', 'GND']]), pk('usb')],
    [fp('F1', 'SMD1206P150TF', 'Fuse:F_1206', [['1', '$1N162'], ['2', 'VBUS_5V']]), pk('chipF')],
    [fp('R1', '5.1k', 'R_0402', [['1', '$1N135'], ['2', 'GND']]), pk('chipR')],
    ...(withR2 ? [[fp('R2', '5k1', 'R_0402', [['1', '$1N134'], ['2', 'GND']]), pk('chipR')] as [Footprint, PkgInfo]] : []),
    [fp('R3', '1k', 'R_0402', [['1', 'VBUS_5V'], ['2', 'GND']]), pk('chipR')],
    // Stiftleiste: GND, Signal (10 kΩ gegen GND), Lastnetz (1 kΩ gegen GND), Ausgang an VBUS_5V
    [fp('J2', 'HDR 1x4', 'Connector_PinHeader_2.54mm:PinHeader_1x04', [['1', 'GND'], ['2', 'SIG'], ['3', 'LOADN'], ['4', 'VBUS_5V']]), pk('header')],
    [fp('R4', '10k', 'R_0402', [['1', 'SIG'], ['2', 'GND']]), pk('chipR')],
    [fp('R5', '1k', 'R_0402', [['1', 'LOADN'], ['2', 'GND']]), pk('chipR')],
    // Micro-USB mit durchnummerierten Pads (Standardbelegung 1 VBUS, 2 D−, 3 D+, 4 ID, 5 GND)
    [fp('J3', 'MICRO-USB-B', 'USB_Micro-B', [['1', 'OUT'], ['2', ''], ['3', ''], ['4', ''], ['5', 'GND']]), pk('usb')],
    [fp('R6', '1k', 'R_0402', [['1', 'OUT'], ['2', 'GND']]), pk('chipR')]
  ]
  const board = { name: 'Test', source: 'easyeda', thickness: 1.6, copperLayers: ['F.Cu', 'B.Cu'], copperThickness: {}, outline: [], bbox: { minX: 0, minY: 0, maxX: 10, maxY: 10 },
    graphics: [], texts: [], tracks: [], vias: [], zones: [], footprints: parts.map(p => p[0]), nets: NETS, warnings: [] } as unknown as Board
  return { board, pkgs: new Map(parts.map(([f, k]) => [f.ref, k])) }
}
const { board, pkgs } = makeBoard()
const avg = (a: Float32Array, from = 0.5) => { let s = 0, n = 0; for (let k = Math.floor(a.length * from); k < a.length; k++) { s += a[k]; n++ } return s / n }
const vNet = (sim: ReturnType<typeof simulateBoard>, name: string) => avg(sim.result.v[sim.built.netNode.get(name)!])
const withPins = (pins: Record<string, Partial<ConnPinCfg>>, expert = true): CircuitConfig => ({ ...emptyConfig(), connExpert: expert, connPins: pins })

// ---------- Pinrollen USB-C ----------
{
  const b = buildCircuit(board, pkgs, {}, emptyConfig())
  const j1 = b.conns.find(c => c.ref === 'J1')!
  const role = (pad: string) => j1.pins.find(p => p.pad === pad)
  ok(j1.type === 'usb-c', `J1 als USB-C-Buchse erkannt (${j1.title})`)
  ok(role('A4B9')?.role === 'vbus' && role('B4A9')?.role === 'vbus' && role('A1B12')?.role === 'gnd', 'A4B9/B4A9 = VBUS, A1B12 = GND (kombinierte Pad-Namen)')
  ok(role('A5')?.role === 'cc1' && role('B5')?.role === 'cc2', 'A5 = CC1, B5 = CC2')
  ok(role('A6')?.role === 'dp' && role('B6')?.role === 'dp' && role('A7')?.role === 'dn' && role('B7')?.label === 'D−', 'A6/B6 = D+, A7/B7 = D−')
  ok(role('A8')?.role === 'nc' && /SBU1/.test(role('A8')!.label) && /SBU2/.test(role('B8')!.label), 'A8/B8 = SBU1/SBU2, nicht angeschlossen')
  ok(role('1')?.role === 'shield', 'Pad 1 (Gehäuse) = Schirm')
  ok(/Rd 5,1 kΩ \(R1\)/.test(role('A5')?.detail ?? '') && /R2/.test(role('B5')?.detail ?? ''), `Rd an CC erkannt: ${role('A5')?.detail}`)
  ok(j1.notes.length === 0, 'mit Rd an beiden CC kein Hinweis')
  ok(/über F1 .* an VBUS_5V/.test(role('A4B9')?.detail ?? ''), `VBUS-Weg: ${role('A4B9')?.detail}`)
  const vb = b.ext.find(x => x.net === '$1N162')!
  ok(vb.suggested && vb.applied.role === 'source' && vb.applied.value === 5 && /USB 2\.0 Spec 7\.2\.1/.test(vb.why), `VBUS automatisch 5 V mit Quelle: ${vb.why}`)
  ok(['$1N135', '$1N134', '$1N131'].every(n => b.ext.find(x => x.net === n)?.applied.role === 'none'), 'CC und D+ bleiben offen')
  ok(b.plugged.includes('J1'), 'J1 bekommt den Gegenstecker (Einspeisung)')
  const j3 = b.conns.find(c => c.ref === 'J3')!
  ok(j3.type === 'usb' && j3.pins[0].role === 'vbus' && j3.pins[0].how === 'std' && j3.pins.slice(1, 4).map(p => p.label).join() === 'D− (nicht angeschlossen),D+ (nicht angeschlossen),ID (nicht angeschlossen)' && j3.pins[4].role === 'gnd', `Micro-USB nach Standardbelegung: ${j3.pins.map(p => p.label).join(' · ')}`)
  ok(b.ext.find(x => x.net === 'OUT')?.applied.value === 5, 'VBUS der Micro-USB-Buchse ebenfalls 5 V')
  const j2 = b.conns.find(c => c.ref === 'J2')!
  ok(j2.type === 'header' && j2.pins.find(p => p.pad === '4')?.role === 'vbus', 'Stiftleiste: Pin am Netz VBUS_5V als VBUS erkannt')
  const noRd = buildCircuit(makeBoard(false).board, makeBoard(false).pkgs, {}, emptyConfig()).conns.find(c => c.ref === 'J1')!
  ok(noRd.notes.some(n => /CC2 ohne Rd 5,1 kΩ/.test(n) && /4\.11\.1/.test(n)), 'fehlendes Rd an CC2 ergibt Hinweis mit Normstelle')
}

// ---------- Einfacher Modus simuliert: VBUS 5 V ----------
{
  const sim = simulateBoard(board, pkgs, {}, emptyConfig())
  const v = vNet(sim, 'VBUS_5V')
  ok(Math.abs(v - 5) < 0.01, `VBUS_5V ≈ 5 V (${v.toFixed(4)} V)`)
  const behind = sim.built.ext.find(x => x.net === 'VBUS_5V')!
  ok(!behind.suggested && behind.applied.role === 'none' && /über F1 aus \$1N162/.test(behind.why), `VBUS_5V hinter F1 bekommt keine zweite Einspeisung (${behind.why})`)
}

// ---------- Expertenmodus: Pin überschreibt Netz-Vorgabe ----------
{
  const cfg = withPins({ 'J1.A4B9': { role: 'source', v: 9, ri: 0.05 } })
  cfg.ext['$1N162'] = { role: 'source', value: 5 }
  const sim = simulateBoard(board, pkgs, {}, cfg)
  const vb = sim.built.ext.find(x => x.net === '$1N162')!
  ok(!!vb.byPins?.includes('J1.A4B9'), 'Netz-Vorgabe ruht, Pin hat Vorrang')
  ok(!sim.built.circuit.elems.some(e => e.ref === 'Quelle $1N162') && sim.built.circuit.elems.some(e => e.ref === 'Quelle J1.A4B9'), 'nur die Pin-Quelle ist im Netzwerk')
  // 9 V über Ri 0,05 Ω + F1 0,05 Ω an 1 kΩ: 9 · 1000 / 1000,1
  const v = vNet(sim, 'VBUS_5V')
  ok(Math.abs(v - 9 * 1000 / 1000.1) < 0.005, `VBUS_5V aus der Pin-Quelle ≈ 9 V (${v.toFixed(4)} V)`)
  const off = buildCircuit(board, pkgs, {}, withPins({ 'J1.A4B9': { role: 'source', v: 9 } }, false))
  ok(!off.ext.find(x => x.net === '$1N162')?.byPins && off.connPins.length === 0, 'ohne Expertenmodus ruhen gespeicherte Pin-Einstellungen')
  const open = simulateBoard(board, pkgs, {}, withPins({ 'J1.A4B9': { role: 'none' } }))
  ok(Math.abs(vNet(open, 'VBUS_5V')) < 0.01, 'Pin „offen" überschreibt die automatische 5-V-Vorgabe')
}

// ---------- Konstantstromlast ----------
{
  const sim = simulateBoard(board, pkgs, {}, withPins({ 'J2.4': { role: 'load', load: 'amp', i: 0.2 } }))
  const st = sim.built.connPins.find(s => s.key === 'J2.4')!
  const i = avg(sim.result.i[st.elem!])
  const v = vNet(sim, 'VBUS_5V')
  // 5 V, Ri 0,02 Ω + F1 0,05 Ω; 0,2 A + U/1 kΩ
  ok(Math.abs(i - 0.2) < 1e-6, `Konstantstrom 0,2 A (${i.toFixed(6)} A)`)
  ok(Math.abs(v - (5 - 0.07 * (0.2 + v / 1000))) < 1e-3, `Spannung unter Last ${v.toFixed(4)} V`)
  const dead = simulateBoard(board, pkgs, {}, withPins({ 'J2.3': { role: 'load', load: 'amp', i: 0.1 } }))
  const vl = vNet(dead, 'LOADN')
  ok(vl > -0.01 && vl < 0.01, `Konstantstromlast an unversorgtem Netz zieht es nicht negativ (${vl.toFixed(5)} V)`)
  const r = simulateBoard(board, pkgs, {}, withPins({ 'J2.4': { role: 'load', load: 'ohm', r: 50 } }))
  const ir = avg(r.result.i[r.built.connPins[0].elem!])
  ok(Math.abs(ir - vNet(r, 'VBUS_5V') / 50) < 1e-4, `Last 50 Ω: ${ir.toFixed(4)} A`)
}

// ---------- Signalquelle und GND ----------
{
  const sim = simulateBoard(board, pkgs, {}, withPins({ 'J2.2': { role: 'signal', lo: 0, v: 3.3, f: 1000, duty: 0.25, ri: 50 } }))
  ok(sim.duration <= 0.0041 && sim.duration >= 0.0039, `Zeitfenster passt zur Signalfrequenz (${(sim.duration * 1e3).toFixed(1)} ms)`)
  const a = sim.result.v[sim.built.netNode.get('SIG')!]
  let lo = Infinity, hi = -Infinity
  for (const x of a) { if (x < lo) lo = x; if (x > hi) hi = x }
  const hiExp = 3.3 * 10000 / 10050
  const m = avg(a, 0)
  ok(Math.abs(hi - hiExp) < 0.01 && Math.abs(lo) < 0.01, `Rechteck 0…${hiExp.toFixed(3)} V am 10-kΩ-Eingang (gemessen ${lo.toFixed(3)}…${hi.toFixed(3)} V)`)
  ok(Math.abs(m - hiExp * 0.25) < 0.05, `Mittelwert nach Tastgrad 25 % (${m.toFixed(3)} V)`)
  const g = simulateBoard(board, pkgs, {}, withPins({ 'J2.3': { role: 'gnd' }, 'J1.A4B9': { role: 'source', v: 5 } }))
  ok(Math.abs(vNet(g, 'LOADN')) < 1e-6, 'Pin „mit GND verbunden" legt das Netz auf 0 V')
}

// ---------- Widerspruchswarnung ----------
{
  const b = buildCircuit(board, pkgs, {}, withPins({ 'J1.A4B9': { role: 'source', v: 5 }, 'J1.B4A9': { role: 'source', v: 9 } }))
  ok(b.warnings.some(w => /Widersprüchliche Pin-Vorgaben am Netz \$1N162/.test(w) && /J1\.A4B9/.test(w) && /J1\.B4A9/.test(w)), 'zwei Quellen mit 5 V und 9 V am selben Netz: Warnung')
  ok(b.connPins.every(s => s.conflict), 'beide Pins als Widerspruch markiert')
  const same = buildCircuit(board, pkgs, {}, withPins({ 'J1.A4B9': { role: 'source', v: 5 }, 'J1.B4A9': { role: 'source', v: 5 } }))
  ok(!same.warnings.some(w => /Widersprüchlich/.test(w)), 'gleiche Quelle an beiden VBUS-Pins: kein Widerspruch')
  const loadOk = buildCircuit(board, pkgs, {}, withPins({ 'J1.A4B9': { role: 'source', v: 5 }, 'J1.B4A9': { role: 'load', r: 10 } }))
  ok(!loadOk.warnings.some(w => /Widersprüchlich/.test(w)), 'Quelle und Last am selben Netz: kein Widerspruch')
  const short = buildCircuit(board, pkgs, {}, withPins({ 'J1.A4B9': { role: 'gnd' }, 'J1.B4A9': { role: 'source', v: 5 } }))
  ok(short.warnings.some(w => /Widersprüchlich/.test(w) && /GND/.test(w)), 'GND und Quelle am selben Netz: Warnung')
  const apart = buildCircuit(board, pkgs, {}, withPins({ 'J2.4': { role: 'gnd' }, 'J1.A4B9': { role: 'source', v: 5 } }))
  ok(!apart.warnings.some(w => /Widersprüchlich/.test(w)), 'Vorgaben an verschiedenen Netzen (hinter F1): kein Widerspruch')
}

// ---------- Alte Speicherstände ----------
{
  const old = { ext: { '$1N162': { role: 'source', value: 5 } }, pins: {}, closed: {}, flip: {}, pinmap: {}, gpio: {} } as CircuitConfig
  let err = ''
  try {
    const b = buildCircuit(board, pkgs, {}, old)
    ok(b.connPins.length === 0 && b.ext.find(x => x.net === '$1N162')?.applied.value === 5 && !b.ext.some(x => x.byPins), 'Konfiguration ohne connPins/connExpert: wie bisher je Netz')
  } catch (e) { err = (e as Error).message }
  ok(!err, `alte Konfiguration ohne Fehler${err ? ': ' + err : ''}`)
  const merged = { ...emptyConfig(), ...JSON.parse(JSON.stringify(old)) } as CircuitConfig // so lädt die App
  ok(merged.connPins !== undefined && merged.connExpert === false, 'beim Laden ergänzt emptyConfig connPins und connExpert')
  const partial = buildCircuit(board, pkgs, {}, withPins({ 'J2.4': { role: 'load' } }))
  ok(partial.connPins[0]?.cfg.r === 100 && partial.connPins[0].cfg.load === 'ohm', 'Teilangaben je Pin mit Vorgaben ergänzt (Last 100 Ω)')
}

console.log(fails ? `\n${fails} Test(s) fehlgeschlagen` : '\nAlle Tests bestanden')
process.exit(fails ? 1 : 0)
