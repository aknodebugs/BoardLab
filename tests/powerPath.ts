// Energiepfad (review/power.ts):  npx tsx tests/powerPath.ts
// Einschaltvorgang gegen die geschlossene Lösung des Reihenschwingkreises und gegen Messwerte aus einer Applikationsschrift; je Prüfung ein
// gutes und ein schlechtes Beispiel.
import { show, type LimitCheck } from '../src/core/review/derating'
import { contactRating, fuseRating, hotPlug, HOTPLUG_MAX, isPtc, powerChecks, type Stage } from '../src/core/review/power'
import { limitCtx } from '../src/core/review/derating'
import { designReview } from '../src/core/review/review'
import { DC_BIAS, mlccRetention } from '../src/core/review/physics'
import { biasHalf } from '../src/core/sim/models'
import { emptyBoard } from '../src/core/schematic/toBoard'
import { rulesOf } from '../src/core/rules'
import type { Board, Footprint, Pad } from '../src/core/model'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const near = (a: number | undefined, b: number, rel = 0.005) => a !== undefined && Math.abs(a - b) <= rel * Math.abs(b)
type PartDef = [ref: string, value: string, pads: Record<string, string>, opt?: { lib?: string; props?: Record<string, string>; pins?: Record<string, string>; thru?: boolean }]
let y = 0
function build(nets: string[], parts: PartDef[], currents: Record<string, number> = {}): Board {
  const b = emptyBoard('t', 80, 60); b.nets = ['', ...nets]
  for (const [ref, value, pads, opt] of parts) {
    y += 4
    const ps: Pad[] = Object.entries(pads).map(([num, net], i) => ({ num, type: opt?.thru ? 'thru' : 'smd', shape: 'rect', at: { x: 5 + 2.54 * i, y }, local: { x: 2.54 * i, y: 0 }, rot: 0, size: { x: 0.6, y: 0.6 }, rratio: 0, ...(opt?.thru ? { drill: { d: 0.3 } } : {}), layers: ['F.Cu', 'F.Mask'], net: net ? b.nets.indexOf(net) : 0, ...(opt?.pins?.[num] ? { pin: opt.pins[num] } : {}) }) as Pad)
    b.footprints.push({ ref, value, lib: opt?.lib ?? '', at: { x: 5, y }, rot: 0, side: 'top', pads: ps, graphics: [], localGraphics: [], texts: [], models: [], props: opt?.props ?? {}, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: !!opt?.thru } as Footprint)
  }
  if (Object.keys(currents).length) b.rules = { ...rulesOf(b), netCurrent: currents }
  return b
}
const is = (b: Board, rule: string, state: string, msg: string, ref?: string): LimitCheck | undefined => { const l = powerChecks(b).filter(x => x.rule === rule && (!ref || x.ref === ref)), x = l.find(q => q.state === state) ?? l[0]; ok(x?.state === state, `${msg} → ${x?.state ?? 'keine Prüfung'}${x?.value !== undefined ? ` (${show(x.value, x.unit)}${x.limit ? ` von ${show(x.limit, x.unit)}` : ''})` : ''}`); return x }
const none = (b: Board, rule: string, msg: string) => ok(!powerChecks(b).some(x => x.rule === rule && (x.state === 'warn' || x.state === 'error')), msg)

const USB: PartDef[1] = 'USB-C', usb = (net = 'VBUS'): PartDef => ['J1', USB, { A4: net, B4: net, A1: 'GND', B1: 'GND', A5: '', B5: '' }, { lib: 'Connector_USB:USB_C_Receptacle_HRO_TYPE-C-31-M-12' }]
const klemme = (net = '+12V', value = 'Versorgung', ref = 'J2'): PartDef => [ref, value, { 1: net, 2: 'GND' }, { lib: 'TerminalBlock_Phoenix:TerminalBlock_Phoenix_MKDS-1,5-2-5.08_1x02_P5.08mm_Horizontal', thru: true }]
const C = 'Capacitor_SMD:C_1206_3216Metric', E = 'Capacitor_SMD:CP_Elec_6.3x7.7', SOT = 'Package_TO_SOT_SMD:SOT-23'

console.log('Einschaltvorgang gegen die geschlossene Lösung')
{
  // Sprung U auf L–R–C: ζ = R/2·√(C/L), Spitze U·(1 + e^(−πζ/√(1−ζ²))); Energiebilanz: im Widerstand bleibt ½CU², also ∫i²dt = C·U²/(2R)
  const st = (c: number, esr = 1e-6, u0?: number, un?: number): Stage => ({ nets: [1], nodes: ['0', 'n1'], farad: c, caps: [], fuses: [], diodes: [], elems: [{ t: 'C', ref: 'C1', a: 1, b: 0, c, esr, ...(u0 ? { u0, un } : {}) }] })
  for (const [l, c, r] of [[1e-6, 10e-6, 0.1], [0.7e-6, 10e-6, 0.25], [1e-6, 100e-6, 0.5]]) {
    const x = hotPlug(st(c), 12, { l, r }), R = r + 1e-3, z = R / 2 * Math.sqrt(c / l), up = z < 1 ? 12 * (1 + Math.exp(-Math.PI * z / Math.sqrt(1 - z * z))) : 12
    ok(x.ok && near(x.vpk.get(1), up) && near(x.i2t, c * 144 / 2 / R, 0.015), `${l * 1e6} µH, ${c * 1e6} µF, ${r} Ω: ${x.vpk.get(1)!.toFixed(2)} V (Formel ${up.toFixed(2)}), ${x.i2t.toFixed(5)} A²s (Formel ${(c * 144 / 2 / R).toFixed(5)})`)
  }
  // Messung: Analog Devices (Linear Technology) AN88, Tabelle 1: 24 V, 1 µH, 10 µF Keramik → 57,2 V; 22 µF → 41 V. Quelle 10–30 mΩ plus Leitung.
  for (const [uf, meas] of [[10, 57.2], [22, 41]]) {
    const u0 = biasHalf(u => mlccRetention(uf * 1e-6, '1210', 'X5R', u), DC_BIAS.X5R.n), s = st(uf * 1e-6, 5e-3, u0, DC_BIAS.X5R.n), lo = hotPlug(s, 24, { l: 1e-6, r: 0.1 }).vpk.get(1)!, hi = Math.min(hotPlug(s, 24, { l: 1e-6, r: 0.03 }, 0, true).vpk.get(1)!, 24 * HOTPLUG_MAX)
    ok(lo <= meas && meas <= hi + 1e-6, `AN88 ${uf} µF: gemessen ${meas} V liegt zwischen ${lo.toFixed(1)} und ${hi.toFixed(1)} V`)
  }
}

console.log('USB: Kapazität an VBUS, Überschwingen')
{
  const dev = (c: string, extra: PartDef[] = []) => build(['VBUS', 'GND', '+3V3', 'VSYS'], [usb(), ['C1', c, { 1: 'VBUS', 2: 'GND' }, { lib: C }], ...extra])
  is(dev('4.7u 25V'), 'usb-inrush', 'ok', '4,7 µF an VBUS')
  is(dev('10u 25V', [['C2', '100n 25V', { 1: 'VBUS', 2: 'GND' }, { lib: C }]]), 'usb-inrush', 'ok', '10 µF + 100 nF gelten noch als eingehalten')
  const x = is(dev('10u 25V', [['D1', 'SS14', { 1: 'VSYS', 2: 'VBUS' }], ['C2', '47u 10V', { 1: 'VSYS', 2: 'GND' }, { lib: C }]]), 'usb-inrush', 'warn', '10 µF und 47 µF hinter einer Diode')
  ok(near(x?.value, 57e-6), 'Summe 57 µF')
  is(dev('10u 25V', [['U1', 'AP2112K-3.3', { 1: 'VBUS', 2: 'GND', 5: '+3V3' }, { pins: { 1: 'VIN', 2: 'GND', 5: 'VOUT' } }], ['C2', '47u 10V', { 1: '+3V3', 2: 'GND' }, { lib: C }]]), 'usb-inrush', 'ok', '47 µF hinter dem Regler zählen nicht')
  is(dev('4.7u 25V'), 'hotplug-voltage', 'ok', '25-V-Kondensator an 5 V')
  // ζ = 0,25/2·√(10/0,7) = 0,47 → 5 V·(1 + e^(−π·0,47/√(1−0,47²))) = 5,93 V
  const k = is(dev('10u 6.3V'), 'hotplug-voltage', 'ok', '6,3-V-Kondensator beim Einstecken an 5 V'); ok(near(k?.value, 5.93, 0.02), 'Spitze an 1 m USB-Kabel etwa 5,9 V')
  is(dev('10u'), 'hotplug-voltage', 'unknown', 'Kondensator ohne Nennspannung')
  const in24 = (more: PartDef[]) => build(['+24V', 'GND'], [klemme('+24V'), ['C1', '10u 35V', { 1: '+24V', 2: 'GND' }, { lib: 'Capacitor_SMD:C_1210_3225Metric' }], ...more])
  is(in24([]), 'hotplug-voltage', 'warn', '10 µF Keramik 35 V an 24 V: Spitze über der Nennspannung')
  const e = is(in24([['C2', '100u 35V', { 1: '+24V', 2: 'GND' }, { lib: E }]]), 'hotplug-voltage', 'ok', 'mit 100-µF-Elko parallel gedämpft')
  ok(!!e?.inputs.some(i => i.trust === 'geschaetzt' && i.ask), 'Leitung ist als Annahme mit Rückfrage geführt')
}

console.log('Sicherungen und Kontakte')
{
  const fu = (v: string, i?: number, props = {}) => build(['+12V', 'VF', 'GND'], [klemme(), ['F1', v, { 1: '+12V', 2: 'VF' }, { props }], ['C1', '100u 25V', { 1: 'VF', 2: 'GND' }, { lib: E }]], i ? { '+12V': i, VF: i } : {})
  is(fu('2A 250V', 1), 'fuse-load', 'ok', '1 A über 2-A-Sicherung'); is(fu('2A 250V', 1.8), 'fuse-load', 'warn', '1,8 A über 2-A-Sicherung (90 %)'); is(fu('2A 250V', 3), 'fuse-load', 'error', '3 A über 2-A-Sicherung'); is(fu('2A 250V'), 'fuse-load', 'unknown', 'Strom nicht eingetragen')
  is(fu('2A 250V'), 'fuse-voltage', 'ok', '250-V-Sicherung an 12 V'); is(fu('2A 6V'), 'fuse-voltage', 'error', '6-V-Sicherung an 12 V')
  const need = is(fu('2A 250V'), 'fuse-i2t', 'unknown', 'Schmelzintegral unbekannt'); ok(/mindestens/.test(need?.detail ?? '') && (need?.value ?? 0) > 0, 'nötiges Schmelzintegral wird genannt')
  is(fu('2A 250V', undefined, { 'Melting I2t': '5 A²s' }), 'fuse-i2t', 'ok', 'träge Sicherung mit 5 A²s'); is(fu('2A 250V', undefined, { 'Melting I2t': '0.05 A²s' }), 'fuse-i2t', 'warn', 'flinke Sicherung mit 0,05 A²s altert oder schmilzt')
  const f = (value: string) => ({ value, lib: '', props: {}, ref: 'F1' }) as unknown as Footprint
  ok(fuseRating(f('MF-MSMF050')).amps === 0.5 && fuseRating(f('1812L110')).amps === 1.1 && fuseRating(f('500mA')).amps === 0.5 && fuseRating(f('2A-16V')).amps === 2 && fuseRating(f('2A-16V')).volts === 16, 'Typcodes MF-MSMF050 = 0,5 A, 1812L110 = 1,1 A; „2A-16V"')
  ok(isPtc(f('MF-MSMF050')) && isPtc(f('nSMD050')) && !isPtc(f('2A 250V')), 'rückstellende Sicherung erkannt')
  // PTC 0,5 A bei 40 °C: 0,5 · (1 − 0,008·17) = 0,432 A
  const ptc = is(fu('MF-MSMF050', 0.45), 'fuse-load', 'error', 'PTC 0,5 A mit 0,45 A bei 40 °C'); ok(near(ptc?.limit, 0.432), 'Haltestrom bei 40 °C etwa 0,43 A')
  const xh = (i: number) => build(['+12V', 'GND'], [['J2', 'IN', { 1: '+12V', 2: 'GND' }, { lib: 'Connector_JST:JST_XH_B2B-XH-A_1x02_P2.50mm_Vertical', thru: true }]], { '+12V': i })
  is(xh(2), 'contact-current', 'ok', '2 A über JST XH (3 A)'); is(xh(5), 'contact-current', 'error', '5 A über JST XH')
  const r = contactRating(limitCtx(xh(1)), xh(1).footprints[0]); ok(r.a === 3 && !r.guess, 'JST XH: 3 A je Kontakt aus der Katalogangabe')
  // Verteiler: 18 A am Eingang (MKDS 3, 24 A), zwei Lastklemmen mit je 3 A Rückleitung (MKDS 1,5, 13,5 A) – die Lastklemme führt 3 A, nicht 18 A
  const mkds = (s: string) => ({ lib: `TerminalBlock_Phoenix:TerminalBlock_Phoenix_MKDS-${s}-2-5.08_1x02_P5.08mm_Horizontal`, thru: true })
  const dist = build(['+24V', 'GND', 'L1_N', 'L2_N'], [['J1', 'IN', { 1: '+24V', 2: 'GND' }, mkds('3')], ['J2', 'A', { 1: '+24V', 2: 'L1_N' }, mkds('1,5')], ['J3', 'B', { 1: '+24V', 2: 'L2_N' }, mkds('1,5')]], { '+24V': 18, L1_N: 3, L2_N: 3 })
  const e1 = is(dist, 'contact-current', 'ok', 'Eingangsklemme mit dem ganzen Strom', 'J1'), e2 = is(dist, 'contact-current', 'ok', 'Lastklemme mit ihrem Anteil', 'J2'); ok(near(e1?.value, 18) && near(e2?.value, 3) && e2?.limit === 13.5, '18 A am Eingang, 3 A je Lastklemme')
  is(build(['VBUS', 'GND'], [usb()], { VBUS: 4 }), 'contact-current', 'error', '4 A über USB-C ohne 5-A-Kabel')
}

console.log('Rückspeisung zwischen Versorgungen')
{
  const two = (more: PartDef[], jnet = 'VBUS') => build(['VBUS', 'GND', '+5V', 'VEXT', 'VBAT', '+12V'], [usb(), klemme(jnet, 'VIN 5V'), ...more])
  is(two([]), 'supply-backfeed', 'warn', 'USB und Klemme am selben Netz')
  is(two([['D1', 'SS14', { 1: '+5V', 2: 'VBUS' }], ['D2', 'SS14', { 1: '+5V', 2: 'VEXT' }]], 'VEXT'), 'supply-backfeed', 'ok', 'USB und Klemme über zwei Dioden getrennt')
  const bat: PartDef = ['BT1', '18650 Li-Ion', { 1: 'VBAT', 2: 'GND' }, { lib: 'Battery:BatteryHolder_18650' }]
  is(build(['VBUS', 'GND', 'VBAT'], [usb(), bat, ['R1', '0', { 1: 'VBUS', 2: 'VBAT' }]]), 'supply-backfeed', 'error', 'USB über 0 Ω direkt am Li-Ion-Akku')
  is(build(['VBUS', 'GND', 'VBAT'], [usb(), bat, ['D1', 'SS14', { 1: 'VBAT', 2: 'VBUS' }, { lib: 'Diode_SMD:D_SMA' }]]), 'supply-backfeed', 'error', 'Akku über Diode ungeregelt an USB geladen')
  is(build(['VBUS', 'GND', 'VBAT'], [usb(), bat, ['U1', 'TP4056', { 4: 'VBUS', 5: 'VBAT', 3: 'GND' }]]), 'supply-backfeed', 'ok', 'Laderegler dazwischen')
  is(build(['VBUS', 'GND', '+12V'], [usb(), klemme(), ['U1', 'L7805', { 1: '+12V', 2: 'GND', 3: 'VBUS' }, { pins: { 1: 'IN', 2: 'GND', 3: 'OUT' } }]]), 'supply-backfeed', 'warn', '7805-Ausgang direkt an VBUS', 'J1')
}

console.log('Verpolschutz und Schutzdioden')
{
  const load: PartDef[] = [['U1', 'AMS1117-3.3', { 1: 'GND', 2: '+3V3', 3: 'VP' }, { pins: { 1: 'GND', 2: 'VOUT', 3: 'VIN' } }], ['C1', '100u 25V', { 1: 'VP', 2: 'GND' }, { lib: E }]]
  const mk = (parts: PartDef[]) => build(['+12V', 'GND', 'VP', '+3V3', 'G'], [klemme(), ...parts, ...load])
  is(mk([['R9', '0', { 1: '+12V', 2: 'VP' }]]), 'reverse-polarity', 'warn', 'Klemme direkt an Regler und Elko')
  is(mk([['D1', 'SS34', { 1: 'VP', 2: '+12V' }, { lib: 'Diode_SMD:D_SMA' }]]), 'reverse-polarity', 'ok', 'Diode in Reihe')
  is(mk([['Q1', 'AO4407', { 1: 'G', 2: 'VP', 3: '+12V' }, { lib: SOT, pins: { 1: 'G', 2: 'S', 3: 'D' } }], ['R1', '100k', { 1: 'G', 2: 'GND' }]]), 'reverse-polarity', 'ok', 'P-Kanal-MOSFET, Gate über 100 kΩ an Masse')
  is(mk([['F1', '2A', { 1: '+12V', 2: 'VP' }], ['D1', 'SMBJ15A', { 1: 'VP', 2: 'GND' }, { lib: 'Diode_SMD:D_SMA' }]]), 'reverse-polarity', 'ok', 'Sicherung mit Schutzdiode dahinter')
  is(mk([['D1', 'SMBJ15A', { 1: '+12V', 2: 'GND' }], ['R9', '0', { 1: '+12V', 2: 'VP' }]]), 'tvs-clamp', 'warn', 'TVS an der Klemme klemmt bei 24,4 V, der AMS1117 dahinter verträgt 15 V')
  is(build(['+12V', 'GND', '+3V3'], [klemme(), ['D1', 'SMBJ15A', { 1: '+12V', 2: 'GND' }], ['U1', 'AP63203WU', { 1: '+12V', 2: 'GND', 3: '+3V3' }, { pins: { 1: 'VIN', 2: 'GND', 3: 'OUT' } }]]), 'tvs-clamp', 'ok', 'dieselbe TVS vor einem Regler bis 32 V')
  is(mk([['R9', '0', { 1: '+12V', 2: 'VP' }]]), 'cable-tvs', 'warn', 'Klemme ohne TVS')
  none(build(['VBAT', 'GND', '+3V3'], [klemme('VBAT', 'Akku'), ['U1', 'AP2112K-3.3', { 1: 'VBAT', 2: 'GND', 5: '+3V3' }]]), 'cable-tvs', 'Akku an der Klemme: keine TVS-Meldung')
  const sig = (more: PartDef[]) => build(['+3V3', 'GND', 'IN1'], [['J3', 'Eingang', { 1: 'IN1', 2: 'GND' }, { lib: 'TerminalBlock_Phoenix:TerminalBlock_Phoenix_MKDS-1,5-2-5.08_1x02_P5.08mm_Horizontal', thru: true }], ['U2', 'STM32G030', { 1: '+3V3', 2: 'GND', 3: 'IN1' }, { pins: { 1: 'VDD', 2: 'VSS', 3: 'PA0' } }], ...more])
  is(sig([]), 'cable-tvs', 'warn', 'Signal von der Klemme direkt am Controller', 'J3'); is(sig([['D5', 'PESD3V3', { 1: 'IN1', 2: 'GND' }]]), 'cable-tvs', 'ok', 'Signal mit Schutzdiode', 'J3')
  none(build(['VBUS', 'GND'], [usb(), ['U1', 'AMS1117-3.3', { 3: 'VBUS', 1: 'GND' }]]), 'reverse-polarity', 'USB ist verpolsicher: keine Meldung')
}

console.log('Reglerreserve und Mindestspannung der Controller')
{
  const bat = (reg: string, pins: Record<string, string>, pads: Record<string, string>, cap = '10u 10V') => build(['VBAT', 'GND', '+3V3'], [['BT1', '18650 Li-Ion', { 1: 'VBAT', 2: 'GND' }, { lib: 'Battery:BatteryHolder_18650' }], ['U1', reg, pads, { pins }], ['U2', 'ESP32-WROOM-32E', { 2: '+3V3', 1: 'GND' }, { pins: { 2: '3V3', 1: 'GND' } }], ['C1', cap, { 1: '+3V3', 2: 'GND' }, { lib: C }]])
  // 1117: Dropout über 1 V; 3,7 − 3,3 = 0,4 V Reserve, leer 3,0 V
  const ams = bat('AMS1117-3.3', { 1: 'GND', 2: 'VOUT', 3: 'VIN' }, { 1: 'GND', 2: '+3V3', 3: 'VBAT' })
  is(ams, 'reg-headroom', 'error', 'AMS1117-3.3 am Li-Ion-Akku'); is(ams, 'mcu-undervoltage', 'warn', 'ESP32 bekommt dann bei leerem Akku zu wenig')
  const usb5 = build(['VBUS', 'GND', '+3V3'], [usb(), ['U1', 'AMS1117-3.3', { 1: 'GND', 2: '+3V3', 3: 'VBUS' }, { pins: { 1: 'GND', 2: 'VOUT', 3: 'VIN' } }], ['U2', 'ESP32-WROOM-32E', { 2: '+3V3', 1: 'GND' }, { pins: { 2: '3V3', 1: 'GND' } }], ['C1', '1u 10V', { 1: '+3V3', 2: 'GND' }, { lib: C }]])
  is(usb5, 'mcu-undervoltage', 'ok', 'an USB genug für den ESP32'); is(usb5, 'mcu-bulk', 'warn', '1 µF am ESP32'); is(usb5, 'mcu-supply', 'ok', 'AMS1117 liefert mehr als 500 mA')
  is(ams, 'mcu-bulk', 'ok', '10 µF am ESP32')
  // 1117 (TI LM1117): Abfall 1,086 V + 0,143 Ω · I; ESP32 bis 380 mA → 1,14 V, an USB-Kabelende 4,5 V bleiben 1,2 V
  const h = is(usb5, 'reg-headroom', 'ok', 'AMS1117-3.3 an USB mit ESP32'); ok(near(h?.limit, 1.086 + 0.143 * 0.38), 'Bedarf beim Strom der Schiene, nicht bei Nennstrom')
  const avr = (v: string, q: string) => build([v, 'GND', 'X1', 'X2'], [['U1', 'ATmega328P-AU', { 4: v, 3: 'GND', 7: 'X1', 8: 'X2' }, { pins: { 4: 'VCC', 3: 'GND', 7: 'XTAL1', 8: 'XTAL2' } }], ['Y1', q, { 1: 'X1', 2: 'X2' }, { lib: 'Crystal:Crystal_SMD_3225' }]])
  const a = is(avr('+3V3', '16MHz'), 'mcu-undervoltage', 'error', 'ATmega328P mit 16 MHz an 3,3 V'); ok(near(a?.limit, 3.78), 'Grenze 3,78 V')
  is(avr('+3V3', '8MHz'), 'mcu-undervoltage', 'ok', '8 MHz an 3,3 V'); is(avr('+5V', '16MHz'), 'mcu-undervoltage', 'ok', '16 MHz an 5 V')
}

console.log('Befunde der Entwurfsprüfung')
{
  const r = designReview(build(['VBUS', 'GND'], [usb(), klemme('VBUS', 'VIN 5V'), ['C1', '22u 10V', { 1: 'VBUS', 2: 'GND' }, { lib: C }]]))
  ok(r.some(f => f.rule === 'supply-backfeed' && f.severity === 'warn' && /J1/.test(f.title) && /J2/.test(f.title)), 'Rückspeisung erscheint in der Entwurfsprüfung')
  ok(r.some(f => f.rule === 'usb-inrush' && /22 µF/.test(f.title) && /USB 2\.0/.test(f.source)), 'USB-Kapazität mit Wert, Grenze und Quelle')
  const h = r.find(f => f.rule === 'hotplug-voltage'); ok(!h || /Angenommen: Zuleitung/.test(h.detail), 'Annahmen stehen im Befund')
}
console.log(failed ? `${failed} FEHLER` : 'alles in Ordnung')
process.exit(failed ? 1 : 0)
