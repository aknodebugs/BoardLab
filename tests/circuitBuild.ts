// Schaltung aus der Platine ableiten (core/circuit/build, regulator, measure): Regler richtig herum, Brücken, nicht bestückte Teile,
// Ferrite, Batterien, Masse ohne Namen, CC-Pins, Frequenz und Tastgrad. Sollwerte von Hand gerechnet.   npx tsx tests/circuitBuild.ts
import { buildCircuit, emptyConfig, simulateBoard, type CircuitConfig } from '../src/core/circuit/build'
import { measure } from '../src/core/circuit/measure'
import { runSimChecks, type SimCheck } from '../src/core/review/expect'
import { fixedVout } from '../src/core/circuit/regulator'
import type { Board, Footprint } from '../src/core/model'
import type { PkgInfo, PkgKind } from '../src/core/packages'

let fails = 0
const ok = (c: boolean, m: string) => { console.log((c ? '  ok   ' : ' FEHLER ') + m); if (!c) fails++ }
type P = [ref: string, value: string, lib: string, kind: PkgKind, pads: string, extra?: Partial<Footprint>]
/** pads: „1=NETZ 2=NETZ" */
function mk(parts: P[]): { board: Board; pkgs: Map<string, PkgInfo> } {
  const nets = ['']
  const id = (n: string) => { if (!n || n === '-') return 0; let i = nets.indexOf(n); if (i < 0) i = nets.push(n) - 1; return i }
  const fps = parts.map(([ref, value, lib, , pads, extra]) => ({ ref, value, lib, props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, graphics: [], localGraphics: [], texts: [], models: [], tht: false, at: { x: 0, y: 0 }, rot: 0, side: 'top', layer: 'F.Cu',
    pads: pads.split(' ').map((t, i) => { const k = t.indexOf('='); return { num: t.slice(0, k), type: 'smd', shape: 'rect', net: id(t.slice(k + 1)), at: { x: i, y: 0 }, local: { x: i, y: 0 }, rot: 0, size: { x: 1, y: 1 }, rratio: 0, layers: ['F.Cu'] } }), ...extra }) as unknown as Footprint)
  const board = { name: 'T', source: 'kicad', thickness: 1.6, copperLayers: ['F.Cu', 'B.Cu'], copperThickness: {}, outline: [], bbox: { minX: 0, minY: 0, maxX: 9, maxY: 9 }, graphics: [], texts: [], tracks: [], vias: [], zones: [], footprints: fps, nets, warnings: [] } as unknown as Board
  return { board, pkgs: new Map(parts.map(([ref, , , kind]) => [ref, { kind, cx: 0, cy: 0, l: 2, w: 1, h: 1, theta: 100, label: kind } as PkgInfo])) }
}
const build = (parts: P[], cfg: CircuitConfig = emptyConfig()) => { const b = mk(parts); return buildCircuit(b.board, b.pkgs, {}, cfg) }
const run = (parts: P[], cfg: CircuitConfig = emptyConfig()) => { const b = mk(parts), s = simulateBoard(b.board, b.pkgs, {}, cfg); return { s, v: (n: string) => { const a = s.result.v[s.built.netNode.get(n)!]; return a[a.length - 1] }, i: (r: string) => { const k = s.built.circuit.elems.findIndex(e => e.ref === r); return s.result.i[k][s.result.t.length - 1] } } }
const src = (net: string, value: number): CircuitConfig => ({ ...emptyConfig(), ext: { [net]: { role: 'source', value } } })
const J = (net: string): P => ['J1', 'Klemme', 'Terminal', 'terminal', `1=${net} 2=GND`]

// ---------- Aufwärtswandler: 5 V → 12 V an 120 Ω (0,1 A) ----------
{
  const boost: P[] = [J('+5V'), ['U1', 'MT3608', 'SOT-23-6', 'gullwing', '1=SW1 2=GND 3=FB1 4=+5V 5=+5V 6=-'], ['L1', '22uH', 'L_0630', 'chipL', '1=+5V 2=SW1'], ['D1', 'SS34', 'D_SMA', 'diode', 'K=+12V A=SW1'], ['R1', '120R', 'R_2512', 'chipR', '1=+12V 2=GND']]
  const r = run(boost)
  const reg = r.s.built.circuit.elems.find(e => e.t === 'REG')
  const p = r.s.built.parts.find(x => x.ref === 'U1')!
  ok(reg?.t === 'REG' && r.s.built.circuit.nodes[reg.in] === '+5V' && r.s.built.circuit.nodes[reg.out] === '+12V' && reg.vset === 12, `Aufwärtswandler richtig herum: ${p.model}, ${p.pins}`)
  // Leistungsbilanz: 12² / 120 = 1,2 W; ÷ 0,9 Wirkungsgrad ÷ 5 V = 0,2667 A plus 2 mA Eigenverbrauch
  ok(Math.abs(r.v('+12V') - 12) < 0.05 && Math.abs(Math.abs(r.i('Quelle +5V')) - (1.2 / 0.9 / 5 + 0.002)) < 0.005, `12 V am Ausgang (${r.v('+12V').toFixed(3)} V), Eingangsstrom ${Math.abs(r.i('Quelle +5V')).toFixed(4)} A (soll 0,2687)`)
  // auch bei Eingangsnetz ohne Spannung im Namen (Akku) und ohne Pinnamen: Drossel und Diode zeigen die Richtung
  const b2 = build([['J1', 'Akku', 'JST', 'connector', '1=VIN_RAW 2=GND'], ['U1', 'MT3608', 'X', 'gullwing', '1=N1 2=GND 3=FB1 4=VIN_RAW 5=VIN_RAW 6=-'], ['L1', '22uH', 'L', 'chipL', '1=VIN_RAW 2=N1'], ['D1', 'SS34', 'D', 'diode', '1=+12V 2=N1'], ['R1', '1k', 'R', 'chipR', '1=+12V 2=GND']])
  const e2 = b2.circuit.elems.find(e => e.t === 'REG')
  ok(e2?.t === 'REG' && b2.circuit.nodes[e2.in] === 'VIN_RAW' && b2.circuit.nodes[e2.out] === '+12V', 'Aufwärtswandler am unbenannten Eingang über Drossel und Diode erkannt')
  // unter der Mindestspannung liegt der Ausgang nur hinter Drossel und Diode
  const low = run(boost.map(p => p[0] === 'J1' ? J('+5V') : p), src('+5V', 1))
  ok(low.v('+12V') < 1, `1 V Eingang: kein Hochsetzen (${low.v('+12V').toFixed(2)} V)`)
}
// ---------- Abwärtswandler mit Schaltknoten, Drossel und Eingangsfilter ----------
{
  const b = build([J('+24V'), ['L2', '2.2uH', 'L', 'chipL', '1=+24V 2=Net-(C15-Pad1)'], ['U1', 'LMR33630', 'SO-8', 'gullwing', '1=GND 2=Net-(C15-Pad1) 3=EN 4=- 5=FB 6=N6 7=N7 8=Net-(C19-Pad2) 9=GND'], ['L1', '10uH', 'L', 'chipL', '1=Net-(C19-Pad2) 2=+5V']])
  const e = b.circuit.elems.find(e => e.t === 'REG'), p = b.parts.find(x => x.ref === 'U1')!
  ok(e?.t === 'REG' && b.circuit.nodes[e.in] === 'Net-(C15-Pad1)' && b.circuit.nodes[e.out] === '+5V' && e.vset === 5, `Abwärtswandler hinter Eingangsfilter: ${p.pins}`)
  const lm = build([J('+24V'), ['U1', 'LM2596S-5.0', 'TO-263-5', 'dpak', '1=+24V 2=OUT_SW 3=GND 4=VLOGIC 5=GND'], ['L1', '33uH', 'L', 'chipL', '1=OUT_SW 2=VLOGIC']])
  const l = lm.circuit.elems.find(e => e.t === 'REG')
  ok(l?.t === 'REG' && lm.circuit.nodes[l.out] === 'VLOGIC' && l.vset === 5, 'LM2596-5.0: Pin „Output" ist der Schaltknoten, der Ausgang liegt hinter der Drossel')
}
// ---------- Linearregler ----------
{
  const lr = (value: string, a: string, b: string, c: string) => { const x = build([J('+5V'), ['U1', value, 'SOT-223', 'gullwing', `1=${a} 2=${b} 3=${c}`]]); const e = x.circuit.elems.find(e => e.t === 'REG'); return { x, e, p: x.parts.find(q => q.ref === 'U1')! } }
  const a = lr('AMS1117-3.3', 'GND', 'VCC', '+5V')
  ok(a.e?.t === 'REG' && a.x.circuit.nodes[a.e.out] === 'VCC' && a.e.vset === 3.3, `AMS1117-3.3 mit unbenanntem Ausgang: ${a.p.model}`)
  const c = lr('LM1117-2,5', 'GND', '+2,5V', '+5V')
  ok(c.e?.t === 'REG' && c.e.vset === 2.5 && c.p.status === 'ok', 'Dezimalkomma in Typ und Netzname')
  const w = lr('AMS1117-3.3', 'GND', '+1V8', '+5V')
  ok(w.p.status === 'assumed' && /3,3 V.*\+1V8/.test(w.p.note ?? '') && w.x.warnings.some(t => /U1/.test(t)), `Widerspruch zwischen Typ und Netz gemeldet: ${w.p.note}`)
  const u = build([J('NETA'), ['U1', 'LM317', 'X', 'to220', '1=N1 2=NETB 3=NETA']]).parts.find(q => q.ref === 'U1')!
  ok(u.status === 'none' && /benennen/.test(u.note ?? ''), `unbekannte Ausgangsspannung wird nicht geraten: ${u.note}`)
  ok([['LM7805', 5], ['L7812CV', 12], ['K7805-1000R3', 5], ['R-78E3.3-0.5', 3.3], ['AP2112K-3.3', 3.3], ['HT7333-A', 3.3], ['XC6206P332MR', 3.3], ['RT9013-33GB', undefined], ['MCP1700T-3302E', 3.3], ['LM2940CT-12', 12], ['AMS1117-5.0', 5], ['3.3V', 3.3], ['MT3608', undefined], ['LM2596S-ADJ', undefined]].every(([t, v]) => fixedVout(t as string) === v), 'Ausgangsspannung aus der Typenbezeichnung')
}
// ---------- Masse: „0V9" und „5,0V" sind keine Masse; Platine ohne GND-Netz ----------
{
  const b = build([['J1', 'Klemme', 'T', 'terminal', '1=+5,0V 2=GND'], ['R1', '1k', 'R', 'chipR', '1=+5,0V 2=0V9'], ['R2', '1k', 'R', 'chipR', '1=0V9 2=GND']])
  ok(b.netNode.has('+5,0V') && b.netNode.has('0V9') && b.ext[0].applied.value === 5, 'Netze „+5,0V" und „0V9" werden nicht mit Masse verbunden')
  const g = build([['J1', 'Klemme', 'T', 'terminal', '1=$1N1 2=$1N2'], ['U1', 'Modul', 'M', 'module', '5V=$1N1 G=$1N2 D1=$1N3'], ['R1', '1k', 'R', 'chipR', '1=$1N1 2=$1N2']])
  ok(g.ground === '$1N2' && g.warnings.some(w => /\$1N2 ist als Masse angenommen.*U1\.G/.test(w)), 'ohne Netz GND: Masse aus dem Anschluss „G" des Moduls, mit Hinweis')
  const s = build([['J1', 'Klemme', 'T', 'terminal', '1=A 2=B'], ['R1', '1k', 'R', 'chipR', '1=A 2=B']], { ...emptyConfig(), gnd: 'B' })
  ok(s.ground === 'B', 'Massenetz von Hand vorgegeben')
}
// ---------- Nicht bestückt, Brücken, Ferrit, Spule, Netzwerk ----------
{
  const parts: P[] = [J('+5V'), ['R1', '1k', 'R_0603', 'chipR', '1=+5V 2=A'], ['R2', '1k', 'R_0603', 'chipR', '1=A 2=GND', { dnp: true }], ['R3', '10k DNP', 'R_0603', 'chipR', '1=A 2=GND'],
    ['JP1', '', 'Jumper:SolderJumper-2_P1.3mm_Bridged_RoundedPad1.0x1.5mm', 'none', '1=A 2=B'], ['JP2', '', 'Jumper:SolderJumper-2_P1.3mm_Open_RoundedPad1.0x1.5mm', 'none', '1=B 2=C'], ['JP3', '', 'PinHeader_1x02', 'header', '1=B 2=D'], ['JP4', '', 'Jumper:SolderJumper-3_P1.3mm_Bridged12_RoundedPad', 'none', '1=B 2=E 3=GND'],
    ['R4', '1k', 'R', 'chipR', '1=E 2=GND'], ['R5', '1k', 'R', 'chipR', '1=C 2=GND'],
    ['FB1', '600Ω@100MHz 300mΩ 500mA', 'L_0603', 'chipL', '1=+5V 2=F'], ['FB2', '', 'L_0603', 'chipL', '1=+5V 2=G1'], ['L1', '4.7UH', 'L', 'chipL', '1=+5V 2=H1'], ['L2', '0 ohm', 'L', 'chipL', '1=+5V 2=I1'],
    ['R6', '100R', 'R', 'chipR', '1=F 2=GND'], ['RV1', '10k', 'Potentiometer_Bourns', 'pot', '1=+5V 2=W 3=GND'], ['C1', '10 F/50V', 'C', 'chipC', '1=+5V 2=GND'], ['Q1', 'XYZ', 'SOT-23', 'gullwing', '1=A 2=B 3=C']]
  const r = run(parts), p = (ref: string) => r.s.built.parts.find(x => x.ref === ref)!
  ok(p('R2').model === 'nicht bestückt' && p('R3').model === 'nicht bestückt' && !r.s.built.circuit.elems.some(e => e.ref === 'R2' || e.ref === 'R3'), 'nicht bestückte Widerstände (Kennzeichen oder „DNP" im Wert) fehlen in der Rechnung')
  // R1 1 kΩ, geschlossene Brücken (je 1 mΩ), R4 1 kΩ gegen GND: 2,5 V; R5 hängt an der offenen Brücke
  ok(Math.abs(r.v('E') - 2.5) < 0.002 && Math.abs(r.v('C')) < 1e-3, `geschlossene Lötbrücken leiten (E = ${r.v('E').toFixed(4)} V, soll 2,5), offene nicht (C = ${r.v('C').toFixed(4)} V)`)
  ok(p('JP2').status === 'ok' && p('JP3').status === 'assumed' && r.s.built.switches.join() === 'JP2,JP3', 'offene und unbekannte Brücken sind umschaltbar, unbekannte als Annahme markiert')
  const cl = run(parts, { ...emptyConfig(), closed: { JP2: true } })
  ok(Math.abs(cl.v('C') - 5 / 3) < 0.002, `JP2 geschlossen: C = ${cl.v('C').toFixed(4)} V (soll 5/3)`)
  // Ferrit: nur der Gleichstromwiderstand 0,3 Ω in Reihe zu 100 Ω und 20 mΩ Quelle
  ok(p('FB1').status === 'ok' && Math.abs(r.v('+5V') - r.v('F') - r.v('F') / 100 * 0.3) < 1e-4, `Ferrit 600 Ω bei 100 MHz rechnet mit 0,3 Ω Gleichstromwiderstand (${((r.v('+5V') - r.v('F')) * 1e3).toFixed(2)} mV)`)
  ok(p('FB2').status === 'assumed' && !!p('FB2').basis?.inputs?.some(i => i.trust === 'geschaetzt' && i.ask), 'Ferrit ohne Angaben: Annahme mit Rückfrage nach dem DCR')
  ok(/4,7 µH/.test(p('L1').model) && /geschätzt/.test(p('L1').note ?? '') && p('L2').model === 'Brücke 0 Ω', 'Spule „4.7UH" gelesen, Drahtwiderstand als geschätzt ausgewiesen; 0 Ω am Spulenplatz')
  ok(p('RV1').status === 'none' && /Schleiferstellung/.test(p('RV1').note!) && p('C1').status === 'none' && /fehlt das „µ"/.test(p('C1').note!) && /nicht in der Teileliste/.test(p('Q1').note!), 'Gründe für fehlende Teile im Klartext')
}
// ---------- Batterien ----------
{
  const bat = (value: string, pads: string) => build([['BT1', value, 'BatteryHolder', 'battery', pads], ['R1', '1k', 'R', 'chipR', '1=VBAT 2=GND']])
  ok(bat('CR2032', '1=VBAT 2=GND').ext[0].applied.value === 3 && bat('LiPo 7.4V', '1=VBAT 2=GND').ext[0].applied.value === 7.4 && bat('LR6', '1=VBAT 2=GND').ext[0].applied.value === 1.5, 'Nennspannung aus Zelltyp oder Wertfeld (CR2032 3 V, LiPo 7,4 V, LR6 1,5 V)')
  const pack = bat('18650', '1=VBAT 2=BAT1 3=BAT2 4=BAT-')
  ok(pack.ext.every(e => e.applied.role === 'none'), 'Zellenhalter in Reihe: kein Abgriff bekommt eine Zellenspannung gegen Masse')
  const en = build([['J1', 'Kl', 'T', 'terminal', '1=EN1V8 2=GND 3=+1V8'], ['R1', '1k', 'R', 'chipR', '1=EN1V8 2=+1V8']])
  ok(en.ext.find(e => e.net === 'EN1V8')!.applied.role === 'none' && en.ext.find(e => e.net === '+1V8')!.applied.role === 'source', 'Freigabesignal „EN1V8" ist keine Versorgung')
}
// ---------- USB-C: CC ----------
{
  const usb = (r: P[], a5 = 'CC1', b5 = 'CC2') => build([['J1', 'USB-C', 'USB_C_Receptacle', 'usb', `A1B12=GND A4B9=VBUS A5=${a5} B5=${b5} A6=DP A7=DN`], ...r]).conns[0]
  const rd = (ref: string, net: string, v = '5.1k'): P => [ref, v, 'R', 'chipR', `1=${net} 2=GND`]
  ok(usb([rd('R1', 'CC1'), rd('R2', 'CC2')]).notes.length === 0, 'Rd an beiden CC-Pins: kein Hinweis')
  const one = usb([rd('R1', 'CC1')], 'CC1', '-')
  ok(one.notes.length === 1 && /^CC2 ist nicht angeschlossen/.test(one.notes[0]) && /beiden Richtungen/.test(one.notes[0]), 'ein offener CC-Pin wird gemeldet')
  const bad = usb([rd('R1', 'CC1', '1K5'), rd('R2', 'CC2')])
  ok(bad.notes.length === 1 && /CC1 ohne Rd.*R1 hat 1,5 kΩ/.test(bad.notes[0]), 'falscher Wert wird genannt')
  const rp = usb([['R1', '56k', 'R', 'chipR', '1=CC1 2=VBUS'], ['R2', '56k', 'R', 'chipR', '1=CC2 2=VBUS']])
  ok(rp.notes.length === 0 && /als Quelle, Angebot Standardstrom/.test(rp.pins.find(p => p.role === 'cc1')!.detail!), 'Rp 56 kΩ: Buchse als Quelle erkannt, kein falscher Hinweis')
  const ic = usb([['U3', 'FUSB302', 'QFN', 'qfn', '1=CC1 2=CC2 3=GND 4=- 5=-']])
  ok(ic.notes.length === 0 && /U3\.1.*Datenblatt/.test(ic.pins.find(p => p.role === 'cc1')!.detail!), 'CC am Baustein: kein falscher Hinweis, Verweis auf das Datenblatt')
  const ser = usb([['R5', '0R', 'R', 'chipR', '1=CC1 2=CCX'], rd('R1', 'CCX'), rd('R2', 'CC2')])
  ok(ser.notes.length === 0, 'Rd hinter einer 0-Ω-Brücke gefunden')
}
// ---------- Frequenz und Tastgrad: Trapez mit langsamer Flanke, ungleichmäßige Punkte ----------
{
  // Periode 1 ms, Anstieg 0,4 ms, Dach 0,2 ms, Abfall 0,1 ms: Mitte bei 0,2 ms und 0,65 ms → Tastgrad 45 %
  const T = 1e-3, f = (t: number) => { const x = (t % T) / T; return x < 0.4 ? 5 * x / 0.4 : x < 0.6 ? 5 : x < 0.7 ? 5 * (0.7 - x) / 0.1 : 0 }
  const t = Array.from({ length: 1777 }, (_, k) => k * 5.3e-3 / 1776 + (k % 3) * 4e-7), m = measure(t, t.map(f))
  ok(Math.abs(m.freq! / 1000 - 1) < 1e-4 && Math.abs(m.duty! - 0.45) < 2e-4, `Trapez: ${m.freq!.toFixed(3)} Hz (soll 1000), Tastgrad ${(m.duty! * 100).toFixed(3)} % (soll 45)`)
  // Flanke mit einzelnen Punkten zwischen Mitte und Band-Ende: der Zeitpunkt muss am Durchgang durch die Mitte liegen
  const tt: number[] = [], yy: number[] = []
  for (let p = 0; p < 4; p++) for (const [x, y] of [[0, 0], [0.1 + 0.02 * (p % 2), 0.4], [0.3, 0.52], [0.5, 1], [0.8, 1], [0.81, 0]]) { tt.push(p + x); yy.push(y) }
  const mm = measure(tt, yy), r0 = 0.1 + 0.2 * (0.1 / 0.12), r1 = 0.12 + 0.18 * (0.1 / 0.12)
  const want = 1 / ((3 + r1 - r0) / 3)
  ok(Math.abs(mm.freq! - want) < 1e-6, `langsame Flanke mit wenigen Punkten: ${mm.freq!.toFixed(6)} Hz (soll ${want.toFixed(6)})`)
}
// ---------- Dioden: geratene Polung an Masse, Z-Diode, unversorgter Controller, MOSFET mit Datenblattwerten ----------
{
  // Schutzdiode von der Schiene nach Masse ohne Pinnamen: Nach der Pad-Regel (1 = Kathode) wäre sie hier ein Kurzschluss
  const d = run([J('+5V'), ['D1', '1N4007', 'D_SMA', 'diode', '1=GND 2=+5V'], ['R1', '1k', 'R_0603', 'chipR', '1=+5V 2=GND']], src('+5V', 5)), p = d.s.built.parts.find(x => x.ref === 'D1')!
  ok(Math.abs(d.v('+5V') - 5) < 1e-3 && Math.abs(d.i('D1')) < 1e-4 && p.status === 'assumed' && /weil der andere Anschluss an Masse/.test(p.note ?? ''), `Diode Schiene–Masse sperrt, Polung als angenommen gemeldet: ${p.note}`)
  // Z-Diode 5,1 V mit Pinnamen an 12 V über 1 kΩ: Uz bei 6,8 mA nach Datenblatt BZX84C5V1 zwischen 4,8 und 5,4 V
  const z = run([J('+12V'), ['R1', '1k', 'R_0603', 'chipR', '1=+12V 2=VZ'], ['D1', 'BZX84C5V1', 'SOT-23', 'diode', 'K=VZ A=GND']], src('+12V', 12))
  ok(z.v('VZ') > 5.0 && z.v('VZ') < 5.4 && z.s.built.parts.some(x => x.ref === 'D1' && /5,1 V/.test(x.model)), `Z-Diode begrenzt auf ${z.v('VZ').toFixed(3)} V`)
  const blind = build([J('+12V'), ['R1', '1k', 'R_0603', 'chipR', '1=+12V 2=VZ'], ['D1', 'ZENER', 'SOT-23', 'diode', 'K=VZ A=GND']], src('+12V', 12)).parts.find(x => x.ref === 'D1')!
  ok(blind.status === 'assumed' && /nicht lesbar/.test(blind.note ?? ''), 'Z-Diode ohne lesbare Spannung: als angenommen gemeldet')
  // Controller an einer Schiene ohne Einspeisung: 0 V, nicht minus Tausende Volt durch seinen festen Laststrom
  const u = run([['U1', 'STM32F103C8T6', 'LQFP-48', 'gullwing', 'VDD=+3V3 VSS=GND PA0=X'], ['R1', '10k', 'R_0603', 'chipR', '1=+3V3 2=X']])
  ok(u.s.built.circuit.elems.some(e => e.t === 'I') && Math.abs(u.v('+3V3')) < 1e-3 && u.s.result.failed === 0, `unversorgter Controller: Schiene bei ${u.v('+3V3').toFixed(3)} V`)
  // AO3400A: Rds(on) typisch 18 mΩ bei 10 V (Datenblatt); 12 V an 6 Ω, Gate an 10 V
  const m = run([J('+12V'), ['J2', 'Klemme', 'Terminal', 'terminal', '1=G10 2=GND'], ['R1', '6R', 'R_2512', 'chipR', '1=+12V 2=DR'], ['Q1', 'AO3400A', 'SOT-23', 'gullwing', 'G=G10 S=GND D=DR']], { ...emptyConfig(), ext: { '+12V': { role: 'source', value: 12 }, G10: { role: 'source', value: 10 } } })
  const id = m.i('Q1'), pq = m.s.built.parts.find(x => x.ref === 'Q1')!
  ok(Math.abs(m.v('DR') / id - 0.018) < 0.0004 && Math.abs(m.s.power.Q1 - id * id * 0.018) < 0.002 && !!pq.basis?.inputs?.some(x => /Einschaltwiderstand/.test(x.name) && x.trust === 'datenblatt'), `AO3400A: ${(m.v('DR') / id * 1000).toFixed(2)} mΩ bei ${id.toFixed(3)} A, ${(m.s.power.Q1 * 1000).toFixed(1)} mW (${pq.model})`)
}
// ---------- Prüfungen: nur aus einer gültigen, eingeschwungenen Rechnung ----------
{
  const rc = (uF: number): P[] => [['J1', 'Klemme', 'Terminal', 'terminal', '1=IN 2=GND'], ['R1', '10k', 'R_0603', 'chipR', '1=IN 2=OUT'], ['C1', `${uF}uF`, 'C_0805', 'chipC', '1=OUT 2=GND']]
  const cfg: CircuitConfig = { ...emptyConfig(), connExpert: true, connPins: { 'J1.1': { role: 'signal', lo: 0, v: 3.3, f: 1000, duty: 0.25, ri: 50 } } }
  const check = (uF: number, c: CircuitConfig, x: Partial<SimCheck> = {}) => { const b = mk(rc(uF)); return runSimChecks(b.board, [{ id: 'a', q: 'V', target: { kind: 'net', net: 'OUT' }, min: 0.8, max: 0.85, ...x }], { pkgs: b.pkgs, cfg: c }) }
  // τ = 2 ms: Das erste Fenster (4 ms) endet mitten im Anlauf, gerechnet wird darum länger. Eingeschwungen D·U = 0,825 V
  const s = check(0.2, cfg); ok(s.results[0].status === 'ok' && Math.abs(s.results[0].actual! - 0.825) < 0.004, `PWM-Filter τ = 2 ms: ${s.results[0].actual?.toFixed(4)} V (soll 0,825)`)
  const slow = check(100, cfg); ok(slow.results[0].status === 'unknown' && /eingeschwungen/.test(slow.results[0].why ?? ''), `PWM-Filter τ = 1 s: unbekannt – ${slow.results[0].why}`)
  // gescheiterte Rechnung (Quelle ohne gültige Spannung): alles unbekannt, auch wenn die Grenzen passen würden
  const badCfg: CircuitConfig = { ...emptyConfig(), ext: { IN: { role: 'source', value: Infinity } } }
  for (const x of [{ min: -1e9, max: 1e9 }, { min: 1, max: 2 }, { q: 'P' as const, target: { kind: 'part' as const, ref: 'R1' }, min: undefined, max: 5 }, { q: 'I' as const, target: { kind: 'part' as const, ref: 'R1' }, min: undefined, max: 5 }]) {
    const r = check(0.2, badCfg, x)
    ok(r.results[0].status === 'unknown' && !!r.error && !r.simulated, `Rechnung ohne Lösung, ${x.q ?? 'V'} ${x.min ?? ''} … ${x.max}: unbekannt (${r.results[0].why})`)
  }
}

console.log(fails ? `\n${fails} Test(s) fehlgeschlagen` : '\nAlle Tests bestanden')
process.exit(fails ? 1 : 0)
