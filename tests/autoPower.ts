// Verlustleistung je Bauteil automatisch (core/thermal/autoPower): je Formel ein Fall, „offen" am Stecker ohne
// Vorgabe, Vorrang von Simulation und eigenem Wert, Grenze aus Datenblattwerten, Umrechnung Ampere → Watt.
//   npx tsx tests/autoPower.ts
import { ampsFromWatts, autoPowers, effectivePowers, RDS_HOT, userFromEffective, wattsFromAmps, type AutoPower } from '../src/core/thermal/autoPower'
import type { Board, Footprint } from '../src/core/model'
import type { PkgInfo, PkgKind } from '../src/core/packages'

let fails = 0
const ok = (c: boolean, m: string) => { console.log((c ? '  ok   ' : ' FEHLER ') + m); if (!c) fails++ }
const near = (a: number | undefined, b: number, tol = 1e-6) => a !== undefined && Math.abs(a - b) <= tol * Math.max(1, Math.abs(b))

const NETS = ['', 'GND', '+5V', '+3V3', '+12V', 'L', 'N', 'LED_K', 'GATE', 'MOTOR-', 'LOAD', 'VIN_RAW', 'VIN', 'FAN-']
const net = (name: string) => { const i = NETS.indexOf(name); if (i < 0) throw new Error(name); return i }
const fp = (ref: string, value: string, lib: string, pads: string[], extra: Partial<Footprint> = {}) =>
  ({ ref, value, lib, props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, pads: pads.map((n, i) => ({ num: String(i + 1), type: 'smd', layers: ['F.Cu'], net: n ? net(n) : 0 })), ...extra }) as unknown as Footprint
const pk = (kind: PkgKind, l: number, w: number): PkgInfo => ({ kind, cx: 0, cy: 0, l, w, h: 1, theta: 100, label: kind })

const parts: [Footprint, PkgInfo][] = [
  // Linearregler AMS1117-3.3 (SOT-223: 1 GND, 2 OUT, 3 IN, Fahne OUT): 5 V → 3,3 V, Vorgabe 0,5 A am Ausgang
  [fp('U1', 'AMS1117-3.3', 'Package_TO_SOT_SMD:SOT-223-3_TabPin2', ['GND', '+3V3', '+5V', '+3V3']), pk('gullwing', 6.5, 3.5)],
  // AC/DC-Netzteil IRM-10-12 (η 0,8 laut Datenbank), Vorgabe 0,5 A an +12V
  [fp('PS1', 'IRM-10-12', 'Converter_ACDC:Converter_ACDC_MeanWell_IRM-10-xx_THT', ['L', 'N', 'GND', '+12V']), pk('module', 33, 22)],
  // Widerstand an zwei bekannten Spannungen: 1 kΩ und 100 Ω (0603) zwischen +5V und GND
  [fp('R1', '1k', 'Resistor_SMD:R_0603_1608Metric', ['+5V', 'GND']), pk('chipR', 1.6, 0.8)],
  [fp('R2', '100', 'Resistor_SMD:R_0603_1608Metric', ['+5V', 'GND']), pk('chipR', 1.6, 0.8)],
  // Shunt 0,1 Ω zwischen +5V und LOAD (gleiche abgeleitete Spannung): I²R mit der Vorgabe 2 A an LOAD
  [fp('R3', '0R1', 'Resistor_SMD:R_1206_3216Metric', ['+5V', 'LOAD']), pk('chipR', 3.2, 1.6)],
  // LED rot mit Vorwiderstand 330 Ω an +5V: I = (5 − 2,0) V / 330 Ω
  [fp('R4', '330', 'Resistor_SMD:R_0603_1608Metric', ['+5V', 'LED_K']), pk('chipR', 1.6, 0.8)],
  [fp('D1', 'LED rot', 'LED_SMD:LED_0603_1608Metric', ['GND', 'LED_K']), pk('chipLED', 1.6, 0.8)],
  // MOSFET AO3400 (SOT-23: 1 G, 2 S, 3 D), Drain an MOTOR- mit Vorgabe 2 A
  [fp('Q1', 'AO3400', 'Package_TO_SOT_SMD:SOT-23', ['GATE', 'GND', 'MOTOR-']), pk('gullwing', 2.9, 1.3)],
  [fp('J1', 'Motor', 'Connector_JST:JST_XH_B2B-XH-A_1x02_P2.50mm_Vertical', ['+12V', 'MOTOR-']), pk('connector', 7, 5)],
  // Gate-Treiber: Erst er belegt, dass die beiden Transistoren schalten
  [fp('U9', 'TC4427', 'Package_SO:SOIC-8_3.9x4.9mm_P1.27mm', ['GATE', 'GND']), pk('gullwing', 4.9, 3.9)],
  // derselbe MOSFET an einem Stecker ohne Vorgabe: offen
  [fp('Q2', 'AO3400', 'Package_TO_SOT_SMD:SOT-23', ['GATE', 'GND', 'FAN-']), pk('gullwing', 2.9, 1.3)],
  [fp('J2', 'Lüfter', 'Connector_JST:JST_XH_B2B-XH-A_1x02_P2.50mm_Vertical', ['+12V', 'FAN-']), pk('connector', 7, 5)],
  // Schottky-Diode SS34 (Uf 0,5 V laut Datenbank), Vorgabe 1 A an VIN
  [fp('D2', 'SS34', 'Diode_SMD:D_SMA', ['VIN', 'VIN_RAW']), pk('diode', 4.3, 2.6)],
  // Schutzdiode: 0 W; nicht bestücktes Teil: fehlt
  [fp('D3', 'SMAJ15A', 'Diode_SMD:D_SMA', ['GND', '+12V']), pk('diode', 4.3, 2.6)],
  [fp('R5', '10', 'Resistor_SMD:R_0603_1608Metric', ['+5V', 'GND'], { dnp: true }), pk('chipR', 1.6, 0.8)]
]
const board = { nets: NETS, footprints: parts.map(p => p[0]) } as unknown as Board
const pkgs = new Map(parts.map(([f, p]) => [f.ref, p]))
const currents = new Map([[net('+3V3'), { current: 0.5 }], [net('+12V'), { current: 0.5 }], [net('LOAD'), { current: 2 }], [net('MOTOR-'), { current: 2 }], [net('VIN'), { current: 1 }]])
const res = autoPowers({ board, pkgs, currents })
const by = (ref: string, r: AutoPower[] = res) => r.find(a => a.ref === ref)
const show = (a?: AutoPower) => a ? `${a.how} ${a.w ?? '–'} W – ${a.note}` : 'fehlt'

console.log('Formeln')
const u1 = by('U1')
ok(u1?.how === 'berechnet' && near(u1.w, (5 - 3.3) * 0.5 + 5 * 0.005), `Linearregler (Uein − Uaus) · I + Uein · Iq = 1,7 V · 0,5 A + 5 V · 5 mA = 0,875 W: ${show(u1)}`)
ok(near(u1?.pMax, (125 - 25) / 90) && /\(Tj,max 125 − 25 °C\) \/ RθJA/.test(u1?.pMaxFrom ?? ''), `Grenze (Tj,max − Tamb) / RθJA = 100 K / 90 K/W = 1,11 W (${u1?.pMax})`)
const ps = by('PS1')
ok(ps?.how === 'berechnet' && near(ps.w, 12 * 0.5 * (1 / 0.82 - 1)), `Netzteil Paus · (1/η − 1) mit η 0,82 (Datenblatt Mean Well IRM-10, 12 V) = 1,317 W: ${show(ps)}`)
const r1 = by('R1'), r2 = by('R2')
ok(r1?.how === 'berechnet' && near(r1.w, 25 / 1000) && /U²\/R/.test(r1.note), `Widerstand U²/R = 25 V² / 1 kΩ = 25 mW: ${show(r1)}`)
ok(near(r1?.pMax, 0.1) && /Baugröße/.test(r1?.pMaxFrom ?? '') && /geschätzt/.test(r1?.pMaxFrom ?? ''), `Grenze 0603: 0,1 W, als geschätzt gekennzeichnet (${r1?.pMaxFrom})`)
ok(near(r2?.w, 0.25) && r2!.w! > r2!.pMax!, `R2 100 Ω an 5 V: 0,25 W über der Grenze ${r2?.pMax} W → Warnung`)
const r3 = by('R3')
ok(r3?.how === 'berechnet' && near(r3.w, 2 * 2 * 0.1) && /I²R/.test(r3.note), `Shunt I²R = (2 A)² · 0,1 Ω = 0,4 W: ${show(r3)}`)
const d1 = by('D1'), r4 = by('R4'), iLed = (5 - 2.0) / 330
ok(d1?.how === 'berechnet' && near(d1.w, 2.0 * iLed) && /geschätzt/.test(d1.note), `LED Uf · I = 2,0 V · 9,09 mA = 18,2 mW (Uf geschätzt): ${show(d1)}`)
ok(r4?.how === 'berechnet' && near(r4.w, iLed * iLed * 330), `Vorwiderstand der LED: I²R = 27,3 mW: ${show(r4)}`)
const q1 = by('Q1')
ok(q1?.how === 'berechnet' && near(q1.w, 2 * 2 * 0.028 * RDS_HOT), `MOSFET I² · Rds(on) · ${RDS_HOT} = 4 A² · 28 mΩ · 1,5 = 0,168 W: ${show(q1)}`)
const d2 = by('D2')
ok(d2?.how === 'berechnet' && near(d2.w, 0.5 - 0.08 * Math.log10(3)) && d2.basis?.hi === 0.5, `Diode Uf(1 A) · I = 0,46 V · 1 A, höchstens 0,5 W: ${show(d2)}`)
ok(near(d2?.pMax, (125 - 25) / 55), `Grenze Diode aus RθJA 55 K/W: ${d2?.pMax}`)
ok(by('D3')?.how === 'typisch' && by('D3')?.w === 0, `Schutzdiode: 0 W (${show(by('D3'))})`)
ok(!by('R5') && !by('J1'), 'nicht bestücktes Teil und Stecker ohne eigene Leistung fehlen in der Liste')

console.log('Aufwärtswandler')
{
  // MT3608, 5 V → 12 V: Durch die Spule fließt der Eingangsstrom; am Netz +5V steckt er schon in der Last des Bausteins
  const run = (amps: number, dcr: number, lib = 'Diode_SMD:D_SMA') => {
    const names = ['', 'GND', '+5V', '+12V', 'SW1', 'FB1'], n = (x: string) => names.indexOf(x), f = (ref: string, value: string, l: string, pads: string[], o: Partial<Footprint> = {}) => ({ ...fp(ref, value, l, pads.map(() => ''), o), pads: pads.map((x, i) => ({ num: String(i + 1), type: 'smd', layers: ['F.Cu'], net: n(x) })) }) as unknown as Footprint
    const l: [Footprint, PkgInfo][] = [[f('U1', 'MT3608', 'Package_TO_SOT_SMD:SOT-23-6', ['SW1', 'GND', 'FB1', '+5V', '+5V', 'GND']), pk('gullwing', 2.9, 1.6)], [f('L1', '22uH', 'Inductor_SMD:L_0630', ['+5V', 'SW1'], { loss: { dcr } }), pk('chipL', 7, 7)], [f('D1', 'SS34', lib, ['+12V', 'SW1']), pk('diode', 4.3, 2.6)]]
    const b = { nets: names, footprints: l.map(x => x[0]) } as unknown as Board, r = autoPowers({ board: b, pkgs: new Map(l.map(([x, p]) => [x.ref, p])), currents: new Map([[n('+12V'), { current: amps }]]) })
    return { coil: r.find(a => a.ref === 'L1'), chip: r.find(a => a.ref === 'U1'), names }
  }
  const { coil, names } = run(0.3, 50)
  ok(coil?.how === 'berechnet' && coil.current! > 0.3 * 12 / 5 && names[coil.currentNet!] === '+5V', `Spulenstrom ${coil?.current?.toFixed(2)} A gehört zum Eingang ${names[coil?.currentNet ?? 0]}, nicht zum Ausgang`)
  const all = [[0.1, 5], [0.3, 50], [0.3, 300], [1, 100], [1, 400]].map(([a, d]) => run(a, d).chip), bad = all.filter(x => x?.w === undefined || !(x.basis!.lo! <= x.w + 1e-12 && x.w <= x.basis!.hi! + 1e-12))
  ok(!bad.length, `Wert des Bausteins liegt immer in seinem Bereich${bad.map(x => ` – ${x?.basis?.lo} ${x?.w} ${x?.basis?.hi} ${x?.note}`).join('')}`)
}

console.log('offen')
const q2 = by('Q2')
ok(q2?.how === 'offen' && q2.w === undefined && /J2/.test(q2.note) && /Stecker ohne Vorgabe/.test(q2.note), `MOSFET am Stecker J2 ohne Vorgabe: offen – ${q2?.note}`)
ok(q2?.amp?.kind === 'i2r' && near(wattsFromAmps(q2.amp, 1), 0.028 * RDS_HOT), 'offen, aber Eingabe in Ampere möglich: 1 A → 42 mW')
const withLoad = autoPowers({ board, pkgs, currents, ext: { 'FAN-': { role: 'load', value: 1 } } })
ok(by('Q2', withLoad)?.how === 'offen', 'Last-Vorgabe an einem Netz ohne bekannte Spannung: bleibt offen')
const withSrc = autoPowers({ board, pkgs, currents, ext: { 'FAN-': { role: 'source', value: 12 } } })
ok(by('Q2', withSrc)?.how === 'offen', 'Quelle ohne Last: Strom weiter unbekannt, offen')

console.log('Expertenmodus der Simulation (Pin-Einstellungen)')
// Konstantstromlast 1 A am Steckerpin J2.2 (FAN-): liefert den Strom für Q2 – aber nur bei eingeschaltetem Expertenmodus
const pinLoad = { 'J2.2': { role: 'load' as const, load: 'amp' as const, i: 1 } }
const exOn = autoPowers({ board, pkgs, currents, connPins: pinLoad, connExpert: true })
ok(by('Q2', exOn)?.how === 'berechnet' && near(by('Q2', exOn)?.w, 0.028 * RDS_HOT) && near(by('Q2', exOn)?.current, 1), `Pin-Last 1 A an J2.2 (Expertenmodus): Q2 = ${show(by('Q2', exOn))}`)
const exOff = autoPowers({ board, pkgs, currents, connPins: pinLoad, connExpert: false })
ok(by('Q2', exOff)?.how === 'offen', 'dieselbe Pin-Einstellung bei ausgeschaltetem Expertenmodus ruht: Q2 bleibt offen')
// Pin-Einstellung setzt die Netz-Vorgabe außer Kraft (wie in der Simulation): Netz-Last 1 Ω wäre 12 A, die Pin-Last 0,5 A gilt
const exRest = autoPowers({ board, pkgs, currents, ext: { 'FAN-': { role: 'load', value: 1 } }, connPins: { 'J2.2': { role: 'load', load: 'amp', i: 0.5 } }, connExpert: true })
ok(near(by('Q2', exRest)?.current, 0.5), `Pin-Einstellung vor Netz-Vorgabe: ${by('Q2', exRest)?.current} A`)
// Widerstandslast am Pin mit Quelle am selben Netz (Pin J2.1 an +12V: Quelle 12 V → Spannung bekannt)
const exOhm = autoPowers({ board, pkgs, currents, connPins: { 'J2.2': { role: 'load', load: 'ohm', r: 24 } }, ext: { 'FAN-': { role: 'source', value: 12 } }, connExpert: true })
ok(by('Q2', exOhm)?.how === 'offen', 'Widerstandslast ohne bekannte Netzspannung (Netz-Quelle ruht wegen der Pin-Einstellung): offen')

console.log('Vorrang')
const sim = autoPowers({ board, pkgs, currents, sim: { U1: 0.7 } })
ok(by('U1', sim)?.how === 'simulation' && by('U1', sim)?.w === 0.7 && /875 mW/.test(by('U1', sim)!.note), `Simulation vor Formel: ${show(by('U1', sim))}`)
const eff = effectivePowers(res, { U1: 1.2, Q1: 0, Q2: 0.3 })
ok(eff.U1 === 1.2 && eff.Q1 === 0 && eff.Q2 === 0.3 && near(eff.PS1, 6 * (1 / 0.82 - 1)) && !('J1' in eff), 'eigener Wert vor dem automatischen (auch 0), offen nur mit eigenem Wert')
const user = userFromEffective({ ...eff, R1: 0.5 }, res, { U1: 1.2, Q1: 0, Q2: 0.3 })
ok(user.R1 === 0.5 && user.U1 === 1.2 && !('PS1' in user) && !('R3' in user), 'Änderung über die wirksame Liste: nur Abweichungen werden eigene Werte')
ok(!('U1' in userFromEffective(Object.fromEntries(Object.entries(eff).filter(([k]) => k !== 'U1')), res, { U1: 1.2 })), 'entfernter eigener Wert fällt weg (zurück auf berechnet)')

console.log('Ampere ↔ Watt')
ok(u1?.amp?.kind === 'vi' && near(wattsFromAmps(u1.amp, 1), 1.725) && near(ampsFromWatts(u1.amp, 0.875), 0.5) && ampsFromWatts(u1.amp, 0.01) === 0, 'Linearregler: 1 A → 1,725 W, 0,875 W → 0,5 A, unter dem Ruhestromverlust 0 A')
ok(r1?.amp?.kind === 'i2r' && near(wattsFromAmps(r1.amp, 0.01), 0.1) && near(ampsFromWatts(r1.amp, 0.025), 0.005), 'Widerstand 1 kΩ: 10 mA → 0,1 W, 25 mW → 5 mA')
ok(d1?.amp?.kind === 'vi' && near(wattsFromAmps(d1.amp, 0.02), 0.04), 'LED: 20 mA → 40 mW')
ok(ps?.amp?.kind === 'vi' && near(wattsFromAmps(ps.amp, 1), 12 * (1 / 0.82 - 1)), 'Netzteil: 1 A → 2,63 W Verlust')

console.log(fails ? `\n${fails} FEHLER` : '\nalle Prüfungen ok')
process.exit(fails ? 1 : 0)
