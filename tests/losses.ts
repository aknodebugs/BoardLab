// Verlustleistung gegen veröffentlichte Rechnungen und Datenblätter (core/thermal/losses und autoPower): Regler, Schaltregler mit Diode
// und Spule, MOSFET, LED-Ketten, Netzstrom an Widerständen; dazu Herkunft, Bereich und Rückfragen jedes Werts.
//   npx tsx tests/losses.ts
import { ASK_K, autoPowers, type AutoPower } from '../src/core/thermal/autoPower'
import { buckSwitchLoss, coilLoss, diodeVf, fetConduction, fetSwitching, gateTimes, lossFields, rdsHot } from '../src/core/thermal/losses'
import type { Board, Footprint } from '../src/core/model'
import type { PkgInfo, PkgKind } from '../src/core/packages'

let fails = 0
const ok = (c: boolean, m: string) => { console.log((c ? '  ok   ' : ' FEHLER ') + m); if (!c) fails++ }
const near = (a: number | undefined, b: number, tol = 1e-6) => a !== undefined && Math.abs(a - b) <= tol * Math.max(1e-3, Math.abs(b))
const show = (a?: AutoPower) => a ? `${a.how} ${a.w ?? '–'} W – ${a.note}` : 'fehlt'

console.log('Formeln gegen Datenblätter')
{
  // ROHM „Calculation of Power Loss (Synchronous)", 2016.10, Seite 3: 12 V → 5 V, 3 A, 2 MHz; Durchlass 375 und 367,5 mW, Schalten 360 mW
  const hs = fetConduction(3, 0.1, 5 / 12), ls = fetConduction(3, 0.07, 7 / 12), sw = fetSwitching(12, 3, 4e-9, 6e-9, 2e6)
  ok(near(hs, 0.375) && near(ls, 0.3675) && near(sw, 0.36), `ROHM-Beispiel: oben ${(hs * 1e3).toFixed(1)} mW (375), unten ${(ls * 1e3).toFixed(1)} mW (367,5), Schalten ${(sw * 1e3).toFixed(1)} mW (360)`)
  // Umschaltzeit: Qgd 1,8 nC durch (10 − 4) V/10 Ω = 0,6 A → 3 ns ein, 4 V/10 Ω = 0,4 A → 4,5 ns aus
  const t = gateTimes(1.8e-9, 10, 10, 4)!
  ok(Math.abs(t.tr - 3e-9) < 1e-15 && Math.abs(t.tf - 4.5e-9) < 1e-15 && !gateTimes(1e-9, 10, 3, 4), 'Umschaltzeit aus Gate-Ladung und Gate-Strom; Treiber unter dem Plateau: keine Aussage')
  // Rds(on) warm gegen kalt laut Datenblatt: Uds, Tj, Verhältnis, Typ
  const hot: [number, number, number, string][] = [[30, 125, 28 / 18, 'AO3400A'], [50, 125, 1.1 / 0.7, 'BSS138'], [150, 125, 35.8 / 18.4, 'FDD86250'], [150, 175, 0.040 / 0.014, 'FDP2532'], [500, 100, 1.72, 'IRF840 Bild 4'], [500, 150, 2.28, 'IRF840 Bild 4']]
  for (const [v, tj, want, n] of hot) console.log(`       Rds(on) ${n} bei ${tj} °C: Datenblatt × ${want.toFixed(2)}, Rechnung × ${rdsHot(v, tj).toFixed(2)} (${((rdsHot(v, tj) / want - 1) * 100).toFixed(0)} %)`)
  ok(hot.every(([v, tj, want]) => Math.abs(rdsHot(v, tj) / want - 1) < 0.06), 'Temperaturgang von Rds(on): höchstens 6 % neben sechs Datenblattwerten')
  // Flussspannung bei kleinerem Strom: nie unter der typischen Kennlinie bei 25 °C (sichere Seite); abgelesen aus 1N4007 (Vishay) Bild 4 und SS34 (Vishay) Bild 3
  const vf: [string, number, number, boolean, [number, number][]][] = [['1N4007', 1.1, 1, false, [[1, 0.90], [0.1, 0.755], [0.01, 0.625]]], ['SS34', 0.5, 3, true, [[3, 0.47], [1, 0.40], [0.1, 0.32]]]]
  for (const [n, v, ir, sch, pts] of vf) {
    const got = pts.map(([i]) => diodeVf(v, ir, i, sch))
    ok(got.every((g, k) => g >= pts[k][1] && g <= pts[k][1] * 1.4), `Uf ${n}: ${pts.map(([i, u], k) => `${i} A ${got[k].toFixed(2)} V (Kennlinie ${u})`).join(', ')}`)
  }
  // Datenblatt LM2576 Gleichung 11 mit den Werten des LM2596: 12 V · 5 mA + 5/12 · 3 A · 1,16 V = 0,06 + 1,45 = 1,51 W
  ok(near(buckSwitchLoss(12, 5, 3, 1.16, 5), 1.51), `Schalter eines LM2596 bei 12 V → 5 V, 3 A: ${buckSwitchLoss(12, 5, 3, 1.16, 5).toFixed(3)} W (1,51)`)
  // Effektivwert eines Dreiecks um den Mittelwert: I²·(1 + r²/12)
  ok(near(coilLoss(2, 0.05, 0.4), 4 * 0.05 * (1 + 0.16 / 12)), 'Spule mit 40 % Welligkeit: 1,3 % mehr als Gleichstrom')
  const lf = lossFields({ DCR: '45 mΩ', Wirkungsgrad: '88 %', Iq: '55 µA', fsw: '150 kHz', Wert: '10uH' })
  ok(near(lf.dcr, 45) && near(lf.efficiency, 0.88) && near(lf.iq, 0.055) && near(lf.fsw, 150), `Bauteilfelder gelesen: ${JSON.stringify(lf)}`)
}

/** Kleine Platine: Bezeichner, Wert, Bibliothek, Netze je Pad, Bauform, Länge, Breite */
type Row = [string, string, string, string[], PkgKind, number?, number?]
const seen: AutoPower[] = []
const rig = (rows: Row[], amps: Record<string, number>, o: Partial<Parameters<typeof autoPowers>[0]> = {}, from: 'net' | 'class' = 'net') => {
  const nets = ['', ...new Set(rows.flatMap(r => r[3]).filter(Boolean))]
  const footprints = rows.map(([ref, value, lib, ns]) => ({ ref, value, lib, props: {}, dnp: false, pads: ns.map((n, i) => ({ num: String(i + 1), type: 'smd', layers: ['F.Cu'], net: nets.indexOf(n) })) }) as unknown as Footprint)
  const pkgs = new Map(rows.map(r => [r[0], { kind: r[4], cx: 0, cy: 0, l: r[5] ?? 1.6, w: r[6] ?? 0.8, h: 1, theta: 100, label: r[4] } as PkgInfo]))
  const list = autoPowers({ board: { nets, footprints } as unknown as Board, pkgs, currents: new Map(Object.entries(amps).map(([n, current]) => [nets.indexOf(n), { current, from }])), ...o })
  seen.push(...list)
  return (ref: string) => list.find(a => a.ref === ref)!
}
const R0603 = 'Resistor_SMD:R_0603_1608Metric', SMA = 'Diode_SMD:D_SMA', LED = 'LED_SMD:LED_0603_1608Metric', SOT23 = 'Package_TO_SOT_SMD:SOT-23', TO220 = 'Package_TO_SOT_THT:TO-220-3_Vertical'
const asks = (a?: AutoPower) => (a?.basis?.inputs ?? []).filter(i => i.ask).map(i => i.name)

console.log('Netzstrom und Widerstände')
{
  // Klassenstrom 2 A an +5V: ein Pull-up von 10 kΩ an einer Signalleitung trägt ihn nicht (früher 2² · 10 kΩ = 40 kW)
  const IC = (ref: string, a: string): Row => [ref, 'XY123', 'X:Y', [a, 'GND', '+5V'], 'gullwing']
  const g = rig([['R1', '10k', R0603, ['+5V', 'SDA'], 'chipR'], IC('U1', 'SDA'), IC('U2', 'SDA'), ['R2', '47', R0603, ['+5V', 'BUS'], 'chipR'], IC('U3', 'BUS'), IC('U4', 'BUS'),
    ['R3', '10', R0603, ['OUT', 'MID'], 'chipR'], ['J1', 'Last', 'X:J', ['MID', 'GND'], 'connector'], IC('U5', 'OUT')], { '+5V': 2, MID: 0.1 }, {}, 'class')
  ok(g('R1').w === 0 && near(g('R1').basis!.hi, 5.25 ** 2 / 1e4), `Pull-up 10 kΩ am 2-A-Netz: 0 W, höchstens ${(g('R1').basis!.hi! * 1e3).toFixed(1)} mW`)
  ok(g('R2').how === 'grob' && g('R2').vague === 'klein' && g('R2').basis!.hi! <= 0.1 && !asks(g('R2')).length, `47 Ω am 2-A-Netz: höchstens seine Nennleistung, ohne Frage – ${g('R2').note}`)
  ok(near(g('R3').w, 0.1) && near(g('R3').basis!.lo, 0.1) && !asks(g('R3')).length, `einziger Weg zum Stecker (0,1 A, 10 Ω): 0,1 W – ${g('R3').note}`)
  // einziger Weg, aber 2 A durch 10 kΩ wären 20 kV: die Vorgabe passt nicht, kein Wert
  const v = rig([['R1', '10k', R0603, ['SIG_EN', 'X'], 'chipR'], ['U1', 'XY123', 'X:Y', ['SIG_EN', 'GND', 'X'], 'gullwing']], { SIG_EN: 2 })('R1')
  ok(v.how === 'offen' && /20000 V/.test(v.note), `2 A durch 10 kΩ als einziger Weg: offen – ${v.note}`)
  const p = rig([['R1', '0R1', R0603, ['+5V', 'LOAD'], 'chipR'], ['R2', '0R1', R0603, ['+5V', 'LOAD'], 'chipR'], ['J1', 'Last', 'X:J', ['LOAD', 'GND'], 'connector']], { LOAD: 2 })
  ok(near(p('R1').w, 0.1) && near(p('R2').w, 0.1), `zwei Shunts 0,1 Ω parallel an 2 A: je 1 A, 0,1 W (${p('R1').w})`)
}

console.log('LED-Ketten')
{
  const g = rig([['R1', '330', R0603, ['+12V', 'A'], 'chipR'], ['D1', 'LED rot', LED, ['B', 'A'], 'chipLED'], ['D2', 'LED rot', LED, ['C', 'B'], 'chipLED'], ['D3', 'LED rot', LED, ['GND', 'C'], 'chipLED'], ['TP1', 'TP', 'X:TP', ['A'], 'generic'], ['C1', '100n', 'X:C', ['A', 'GND'], 'chipC'],
    ['R2', '1k', R0603, ['P1', 'E'], 'chipR'], ['D4', 'LED grün', LED, ['GND', 'E'], 'chipLED'], ['U1', 'XY123', 'X:Y', ['P1', 'GND', '+5V', 'P2'], 'gullwing'],
    ['R3', '100', R0603, ['+12V', 'F'], 'chipR'], ['D5', 'LED', LED, ['K', 'F'], 'chipLED'], ['Q1', 'AO3400', SOT23, ['P2', 'GND', 'K'], 'gullwing', 2.9, 1.3]], {})
  const i = (12 - 3 * 2.0) / 330
  ok(near(g('D2').current, i) && near(g('R1').w, i * i * 330) && near(g('D1').w, 2 * i), `drei rote LEDs in Reihe an 12 V, Messpunkt und Kondensator am Knoten: ${(i * 1e3).toFixed(1)} mA – ${g('D2').note}`)
  const e = g('D1').basis!, iLo = (12 * 0.95 - 3 * 2.6) / 330, iHi = (12 * 1.05 - 3 * 1.7) / 330
  ok(near(e.lo, 1.7 * iLo) && near(e.hi, 2.6 * iHi) && !asks(g('D1')).length, `Bereich aus ± 5 % und Uf 1,7 … 2,6 V: ${(e.lo! * 1e3).toFixed(0)} … ${(e.hi! * 1e3).toFixed(0)} mW, zu wenig für eine Frage`)
  ok(near(g('D4').current, 2e-3) && g('D4').basis!.lo === 0 && /eingeschaltet/.test(g('D4').note), `LED am IC-Pin: (5 − 3) V / 1 kΩ = 2 mA, wenn der Pin einschaltet – ${g('D4').note}`)
  ok(near(g('D5').current, (12 - 2.5) / 100) && /Q1 eingeschaltet/.test(g('D5').note) && g('D5').basis!.inputs!.some(x => /Einschaltdauer/.test(x.name)), `LED über MOSFET, Farbe unbekannt: ${g('D5').note}`)
}

console.log('Regler')
{
  // TI SLVA118A Abschnitt 3: TPS78925 mit 3,3 V → 2,5 V und 100 mA: 80 mW, dazu 17 µA · 3,3 V = 56 µW
  const REG = 'Package_TO_SOT_SMD:SOT-223-3_TabPin2'
  const l = rig([['U1', 'AMS1117-2.5', REG, ['GND', '+2V5', '+3V3', '+2V5'], 'gullwing', 6.5, 3.5]], { '+2V5': 0.1 }, { loss: { U1: { iq: 0.017 } } })('U1')
  ok(near(l.w, 0.080056, 1e-5), `SLVA118A: ${(l.w! * 1e3).toFixed(3)} mW (80 mW + 56 µW)`)
  ok(l.basis!.limits!.some(x => /Spannungsabfall/.test(x)), 'zu wenig Abstand zwischen Ein- und Ausgang wird genannt')
  const over = rig([['U1', '78L05', 'Package_TO_SOT_THT:TO-92_Inline', ['+5V', 'GND', '+12V'], 'to92', 5, 4]], { '+5V': 2 })('U1')
  ok(over.how === 'offen' && /Höchststrom 100 mA/.test(over.note), `78L05 mit 2 A Vorgabe: offen – ${over.note}`)
  const neg = rig([['U1', 'LM7905', TO220, ['GND', '-12V', '-5V'], 'to220', 10, 4.5]], { '-5V': 0.5 })('U1')
  ok(near(neg.w, 7 * 0.5 + 12 * 0.001), `Negativregler −12 V → −5 V, 0,5 A: ${neg.w} W (3,5 W + 12 V · 1 mA)`)
  const HT = 'Package_TO_SOT_SMD:SOT-89-3', ht = rig([['U1', 'HT7333', HT, ['GND', '+5V', '+3V3'], 'gullwing', 4.5, 2.5]], { '+3V3': 0.1 })('U1')
  ok(ht.how === 'berechnet' && ht.basis!.inputs!.some(x => x.name === 'Ruhestrom U1' && x.trust === 'fehlt') && near(ht.basis!.hi, (5.25 - 3.3) * 0.1 + 5.25 * 0.011), `Ruhestrom nicht nachgeschlagen: als Lücke genannt und mit bis zu 11 mA im Bereich – ${show(ht)}`)
  const chg = rig([['U1', 'TP4056', 'Package_SO:SOIC-8', ['+5V', 'BAT+', 'GND'], 'gullwing', 5, 4], ['BT1', 'Li-Ion 3.7V', 'X:B', ['BAT+', 'GND'], 'battery']], { 'BAT+': 1 })('U1')
  ok(near(chg.w, 1.3) && chg.basis!.hi! > 2, `Akkulader 5 V, 1 A: Mitte 3,7 V am Akku, leerer Akku 3 V – ${chg.w} W, höchstens ${chg.basis!.hi?.toFixed(2)} W (früher mit vollem Akku 0,8 W)`)
}

console.log('Schaltregler')
{
  const rows: Row[] = [['U1', 'LM2596S-5.0', 'Package_TO_SOT_SMD:TO-263-5_TabPin3', ['+12V', 'SW', 'GND', '+5V', 'GND'], 'dpak', 10, 9], ['L1', '33uH', 'Inductor_SMD:L_12x12mm', ['SW', '+5V'], 'chipL', 12, 12], ['D1', 'SS34', SMA, ['SW', 'GND'], 'diode', 4.3, 2.6], ['C1', '220u', 'X:C', ['+5V', 'GND'], 'elecSMD']]
  const g = rig(rows, { '+5V': 3 }, { loss: { L1: { dcr: 40 } } })
  // Wirkungsgrad 80 % laut Datenblatt LM2596 (12 V, 3 A). Die Summe aller drei Bauteile muss Paus · (1/η − 1) bleiben.
  const total = 15 * (1 / 0.8 - 1), D = (5 + 0.5) / (12 + 0.5), pd = 0.5 * 3 * (1 - D), pl = 9 * 0.04
  ok(near(g('D1').w, pd) && near(g('L1').w, pl) && near(g('U1').w, total - pd - pl), `LM2596 12 V → 5 V, 3 A, η 80 %: Diode ${g('D1').w!.toFixed(2)} W, Spule ${g('L1').w!.toFixed(2)} W, Baustein ${g('U1').w!.toFixed(2)} W, zusammen ${total} W`)
  const b = g('U1').basis!
  ok(b.lo! <= 1.51 && b.hi! >= g('U1').w!, `Bereich des Bausteins ${b.lo!.toFixed(2)} … ${b.hi!.toFixed(2)} W enthält die Datenblattformel (1,51 W)`)
  const h = rig(rows, { '+5V': 3 })
  ok(h('L1').how === 'offen' && asks(h('L1')).includes('DCR L1') && near(h('U1').w, total - pd) && h('U1').basis!.limits!.some(x => /L1 steckt mit im Wert/.test(x)), `ohne DCR: Spule offen mit Frage, ihr Verlust steckt im Baustein (${h('U1').w!.toFixed(2)} W)`)
  // ohne Wirkungsgrad: Schätzwert mit der Spanne üblicher Wandler, so benannt, und die Frage mit dem Betriebspunkt
  const buck: Row[] = [['U1', 'MYBUCK', 'X:SOT-23-6', ['+12V', 'SW', 'GND'], 'gullwing', 2.9, 1.6], ['L1', '4.7uH', 'X:L', ['SW', '+5V'], 'chipL', 6, 6]]
  const u = rig(buck, { '+5V': 2 }, { lib: { MYBUCK: { cls: 'switcher' } } })('U1')
  ok(u.how === 'grob' && near(u.w, 10 / 0.88 - 10) && near(u.basis!.lo, 10 / 0.95 - 10) && near(u.basis!.hi, 10 / 0.75 - 10) && /12 V → 5 V und 2 A/.test(u.basis!.inputs![0].ask ?? ''), `Schaltregler ohne Wirkungsgrad: übliche Spanne, grob geschätzt und gefragt, ${u.basis!.lo?.toFixed(2)} … ${u.basis!.hi?.toFixed(2)} W – ${u.basis!.inputs![0].ask}`)
  const e = rig(buck, { '+5V': 2 }, { lib: { MYBUCK: { cls: 'switcher', efficiency: 0.92 } } })('U1')
  ok(near(e.w, 10 / 0.92 - 10) && e.basis!.inputs![0].trust === 'eingabe', `eigener Wirkungsgrad 92 %: ${e.w?.toFixed(3)} W`)
  // Aufwärtswandler: die Diode trägt den Ausgangsstrom, die Spule den Eingangsstrom (Leistungsbilanz 12,5 V · 0,5 A = 5 V · 1,25 A)
  const up = rig([['U1', 'MT3608', 'Package_TO_SOT_SMD:SOT-23-6', ['SW', 'GND', 'FB', '+5V', '+5V'], 'gullwing', 2.9, 1.6], ['L1', '22uH', 'X:L', ['+5V', 'SW'], 'chipL', 6, 6], ['D1', 'SS34', SMA, ['+12V', 'SW'], 'diode', 4.3, 2.6]], { '+12V': 0.5 }, { loss: { L1: { dcr: 50 } } })
  ok(near(up('L1').current, 1.25) && near(up('L1').w, 1.25 ** 2 * 0.05) && near(up('D1').current, 0.5), `Aufwärtswandler 5 V → 12 V, 0,5 A: Spule ${up('L1').current} A, Diode ${up('D1').current} A`)
}

console.log('MOSFET, Dioden, Spule')
{
  const Q: Row = ['Q1', 'AO3400', SOT23, ['G', 'GND', 'M-'], 'gullwing', 2.9, 1.3], J: Row = ['J1', 'Motor', 'X:J', ['+12V', 'M-'], 'connector'], D: Row = ['D1', 'SS34', SMA, ['+12V', 'M-'], 'diode', 4.3, 2.6], T: Row = ['U9', 'TC4427', 'Package_SO:SOIC-8_3.9x4.9mm_P1.27mm', ['G', 'GND'], 'gullwing', 4.9, 3.9]
  const g = rig([Q, J, D], { 'M-': 2 }, { loss: { Q1: { fsw: 20, tr: 50, tf: 100, vds: 12, duty: 0.5 } } })
  ok(near(g('Q1').w, 4 * 0.028 * 1.5 * 0.5 + 0.5 * 12 * 2 * 150e-9 * 20e3) && /Schalten/.test(g('Q1').note), `PWM 20 kHz, 50 %: Durchlass 84 mW + Schalten 36 mW = ${(g('Q1').w! * 1e3).toFixed(1)} mW`)
  // Geschaltet, aber ohne Schaltzeiten: der Bereich enthält den Schaltverlust nicht – das muss dastehen
  const nt = rig([Q, J, D], { 'M-': 2 }, { loss: { Q1: { fsw: 200, duty: 0.5 } } })('Q1')
  ok(nt.basis!.limits!.some(x => /liegt höher als der angezeigte Bereich/.test(x)) && asks(nt).some(x => /Schaltzeiten/.test(x)), 'Frequenz ohne Schaltzeiten: Verlust als zu klein gekennzeichnet')
  const s = rig([Q, J, D, T], { 'M-': 2 })
  const alone = rig([Q, J, D], { 'M-': 2 })('Q1'); ok(alone.how === 'offen' && asks(alone).includes('Leistung Q1'), `ohne sichtbaren Gate-Treiber ist der Schaltbetrieb nicht belegt: offen mit Frage – ${alone.note}`)
  ok(asks(s('Q1')).some(x => /Schaltfrequenz/.test(x)) && s('Q1').basis!.limits!.some(x => /Schaltverluste sind nicht enthalten/.test(x)), 'ohne Frequenz: fehlende Schaltverluste stehen als Frage und Grenze da')
  ok(s('D1').w === 0 && s('D1').basis!.hi === 1 && asks(s('D1')).length === 1, `Freilaufdiode: Dauerbetrieb 0 W, bei PWM bis 1 W – ${s('D1').note}`)
  const small = rig([['Q1', '2N7002', SOT23, ['G', 'GND', '+12V'], 'gullwing', 2.9, 1.3], J, ['U1', 'A', 'X:Y', ['+12V', 'GND'], 'gullwing']], { '+12V': 5 })('Q1')
  ok(small.how === 'grob' && small.vague === 'klein' && small.basis!.hi! < 1, `2N7002 am 5-A-Netz: nur durch sein Gehäuse begrenzt – ${small.note}`)
  const hv = rig([['Q1', 'IRF840', TO220, ['G', 'M-', 'GND'], 'to220', 10, 4.5], J, T], { 'M-': 2 })('Q1')
  ok(near(hv.w, 4 * 0.85 * 2), `IRF840 (500 V), 2 A: Rds(on) heiß × 2,0 → ${hv.w} W (früher × 1,5 → 5,1 W)`)
  const br = rig([['D1', 'MB6S', 'Package_TO_SOT_SMD:TO-269AA', ['VDC', 'GND', 'AC1', 'AC2'], 'gullwing', 4.8, 3.8], ['J1', 'Last', 'X:J', ['VDC', 'GND'], 'connector']], { VDC: 0.5 })('D1')
  ok(near(br.w, 2 * 1.0 * 0.5) && /zwei Dioden/.test(br.note), `Brückengleichrichter 0,5 A: 2 · 1,0 V · 0,5 A = ${br.w} W`)
  const l = rig([['L1', '10uH', 'X:L', ['VIN', 'VF'], 'chipL', 5, 5], ['J1', 'Ein', 'X:J', ['VIN', 'GND'], 'connector']], { VIN: 2 }, { loss: { L1: { dcr: 50 } } })('L1')
  ok(near(l.w, 0.2) && l.basis!.hi! > 0.25, `Filterdrossel 2 A, 50 mΩ: ${l.w} W`)
  const sim = rig([['R1', '100', R0603, ['X1', 'X2'], 'chipR']], {}, { sim: { R1: 0.01 } })('R1')
  ok(near(sim.current, 0.01), `Simulation 10 mW an 100 Ω: Strom ${sim.current} A`)
  const warm = rig([['R1', '1k', R0603, ['+5V', 'GND'], 'chipR']], {}, { ambient: 100 })('R1')
  ok(near(warm.pMax, 0.1 * 55 / 85) && /gemindert auf 65 %/.test(warm.pMaxFrom ?? ''), `Grenze 0603 bei 100 °C Umgebung: ${warm.pMax?.toFixed(3)} W (voll bis 70 °C, 0 bei 155 °C)`)
}

console.log('Herkunft und Bereich')
{
  const bad = seen.filter(a => !a.basis || a.w !== undefined && (a.basis.lo !== undefined && a.basis.lo > a.w * (1 + 1e-9) || a.basis.hi !== undefined && a.basis.hi < a.w * (1 - 1e-9)))
  ok(!bad.length, `${seen.length} Einträge: Verfahren vorhanden, Wert im Bereich${bad.map(a => ` ${a.ref} ${a.w} ${a.basis?.lo} ${a.basis?.hi}`)}`)
  // Offenes fragt immer, eine Schätzung ab 10 K und 0,25 W, die nicht nur an der Baugröße hängt
  const matters = (a: AutoPower) => a.how === 'offen' || !a.vague && (a.effectK ?? 0) >= ASK_K && Math.max((a.basis?.hi ?? 0) - a.w!, a.w! - (a.basis?.lo ?? a.w!)) >= 0.25
  const silent = seen.filter(matters).filter(a => (a.basis!.inputs ?? []).some(i => i.trust === 'fehlt' || i.trust === 'geschaetzt')).filter(a => !(a.basis!.inputs ?? []).some(i => i.ask)).map(a => `${a.ref} ${a.note.slice(0, 90)} K${a.effectK}`), small = seen.filter(a => !matters(a) && a.how !== 'offen').flatMap(a => (a.basis?.inputs ?? []).filter(i => i.ask && !/^Schalt|Betriebsart/.test(i.name)).map(i => `${a.ref} ${i.name}`))
  ok(!small.length, `was die Temperatur kaum ändert, fragt nicht ${small}`)
  ok(!silent.length, `jede Lücke, die zählt, fragt nach ${silent}`)
  ok(seen.filter(a => a.how === 'offen').every(a => asks(a).length > 0), 'jeder offene Wert stellt eine Frage')
}

console.log(fails ? `\n${fails} FEHLER` : '\nalle Prüfungen ok')
process.exit(fails ? 1 : 0)
