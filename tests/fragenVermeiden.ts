// Was BoardLab selbst weiß, fragt es nicht: Ausgang aus dem Teiler, Messwandler, Heißleiter, Hochfrequenzspulen, isolierte Wandler, TL431. Und wonach es
// nicht fragt, weil keine Antwort etwas ändert, steht mit Grund dabei. Was wirklich fehlt, bleibt offen.   npx tsx tests/fragenVermeiden.ts
import { classify } from '../src/core/packages'
import type { Board } from '../src/core/model'
import { setNetVoltageTool } from '../src/core/design/netVolts'
import { resolvePart } from '../src/core/parts/resolve'
import { autoPowers, unproven, type AutoPower } from '../src/core/thermal/autoPower'
import { readFileSync } from 'node:fs'
import { importBoard } from '../src/core/importBoard'
import { muster } from './golden/boards'
import { stressTest } from '../src/core/quality/stress'
import { isoModule, isSenseTrafo, isTrafo, ntcOhm, rfHenry } from '../src/core/thermal/decode'
import { lossOf } from '../src/core/thermal/partPower'
import { isNotAsked } from '../src/renderer/src/basisText'
import { netAsks, partQuestions } from '../src/renderer/src/partAsk'
import { schaltung, type P } from './fixtures/schaltung'

let failed = 0
const ok = (c: unknown, m: string) => { console.log((c ? '  ok  ' : '  FEHLER  ') + m); if (!c) failed++ }
const R6 = 'Resistor_SMD:R_0603_1608Metric', C6 = 'Capacitor_SMD:C_0603_1608Metric', L4 = 'Inductor_SMD:L_0402_1005Metric', K = (p: string, r = 'J1'): P => [r, 'Klemme', 'TerminalBlock', p]
const run = (parts: P[], volts: Record<string, number> = {}, amps: Record<string, number> = {}) => {
  let b: Board = schaltung(parts, amps); for (const [net, v] of Object.entries(volts)) b = setNetVoltageTool(b, { net, volts: v }).board
  const a = autoPowers({ board: b, pkgs: new Map(b.footprints.map(f => [f.ref, classify(f)])), loss: lossOf(b) }), all = partQuestions(b.footprints, a, {})
  return { b, by: (r: string): AutoPower => a.find(x => x.ref === r)!, asks: all.filter(q => !isNotAsked(q)), skips: all.filter(isNotAsked), nets: netAsks(a) }
}
const about = (r: ReturnType<typeof run>, ref: string) => r.asks.filter(q => q.refs.includes(ref)).map(q => q.input.ask).join(' / '), says = (a: AutoPower) => `${a.how} ${a.w?.toFixed(4) ?? '–'} W, ${a.note}`.slice(0, 170)
const N = (value: string, lib = '', MPN = '') => ({ ref: 'X1', value, lib, props: MPN ? { MPN } : {} }) as never

console.log('Namen lesen')
ok(isSenseTrafo(N('ZMPT101B')) && isTrafo(N('ZMCT103C')) && !isTrafo(N('ZXMN6A07F')) && !isTrafo(N('AO3400A')), 'Messwandler erkannt, Transistoren nicht')
ok(ntcOhm(N('NCP18XH103F03RB')) === 10e3 && ntcOhm(N('KNTC0603/10KF3950')) === 10e3 && ntcOhm(N('NCP1117ST33T3G')) === undefined && ntcOhm(N('10k')) === undefined, 'Heißleiter aus der Bestellnummer, ein Regler mit ähnlichem Namen nicht')
ok(Math.abs(rfHenry(N('LQW15AN4N7B00D'))! - 4.7e-9) < 1e-12 && Math.abs(rfHenry(N('LQG15HS27NJ02D'))! - 27e-9) < 1e-12 && rfHenry({ ref: 'L1', value: '4.7uH', lib: '', props: {} } as never) === undefined, 'Hochfrequenzspule: 4,7 nH ja, 4,7 µH nein')
{ const m = isoModule(N('F0505S-1WR3')), n = isoModule(N('270kHz', '', 'B0505XT-1WR3')), o = isoModule(N('B1203LS-2W')); ok(m?.vOut === 5 && m.watts === 1 && n?.vOut === 5 && o?.vIn === 12 && o.vOut === 3.3 && o.watts === 2 && !isoModule(N('AMS1117-3.3')) && !isoModule(N('LM2596S-5.0')), 'isolierte Wandler: Ausgang und Leistung aus dem Namen, Regler nicht') }

console.log('Regler')
{
  const buckBoost: P[] = [K('1:VSYS 2:GND'), ['U1', 'XYBB38', 'Package_DFN_QFN:QFN-10', '1/VIN:VSYS 2/GND:GND 3/LX1:SA 4/LX2:SB 5/VOUT:+3V3 6/FB:FB 7/EN:VSYS'], ['L1', '1uH', 'Inductor_SMD:L_1210_3225Metric', '1:SA 2:SB'], K('1:+3V3 2:GND', 'J2')]
  const r = run(buckBoost, { VSYS: 3.8, '+3V3': 3.3 }), w = [...r.asks.map(q => q.input), ...r.nets]; ok(!w.some(i => /Ausgangsspannung|\bSB\b/.test(i.ask!)) && w.some(i => /3V3/.test(i.ask!)), `Auf-/Abwärtswandler: Der Ausgang ist +3V3, nicht der Schaltknoten hinter der Spule – ${w.map(i => i.ask).join(' / ').slice(0, 220)}`)
  const z = run(buckBoost, { VSYS: 3.8, '+3V3': 3.3 }, { '+3V3': 0.5 }); ok(!z.nets.length && /DCR/.test(about(z, 'L1')) && !/Ausgangsspannung/.test(about(z, 'U1')), `mit eingetragenem Ausgangsstrom fehlt der Spule nur noch der Widerstand: ${about(z, 'L1')}`)
  ok(w.filter(i => /3V3/.test(i.ask!) && /Strom|strom/.test(i.ask!)).length === 1, 'Regler und Spule fragen den Ausgangsstrom zusammen einmal')
  // Teiler 100k / 33k an 0,8 V: 3,22 V, ohne dass jemand die Schiene benennt
  const d = run([K('1:+12V 2:GND'), ['U1', 'TPS54302DDCR', 'Package_TO_SOT_SMD:SOT-23-6', '1/GND:GND 2/SW:SW 3/VIN:+12V 4/FB:FB 5/EN:EN 6/BOOT:BST'], ['L1', '10uH', 'Inductor_SMD:L_1210_3225Metric', '1:SW 2:VX'], ['R1', '100k', R6, '1:VX 2:FB'], ['R2', '22k', R6, '1:FB 2:GND'], K('1:VX 2:GND', 'J2')], { '+12V': 12 }, { VX: 0.5 })
  ok(!/Ausgangsspannung/.test(about(d, 'U1')) && d.by('U1').how !== 'offen', `Ausgang aus dem Teiler: ${says(d.by('U1'))}`)
  const s = run([K('1:+12V 2:GND'), ['U1', 'TPS5430DDAR', 'Package_SO:SOIC-8', '1/BOOT:BST 2/VIN:+12V 3/GND:GND 4/VSENSE:FB 5/PH:SW'], ['L1', '10uH', 'Inductor_SMD:L_1210_3225Metric', '1:SW 2:+3V3'], ['D1', 'SS34', 'Diode_SMD:D_SMA', '1/K:SW 2/A:GND'], K('1:+3V3 2:GND', 'J2')], { '+12V': 12, '+3V3': 3.3 })
  ok(s.nets.filter(i => /U1/.test(i.ask!)).length === 1 && !/Strom/.test(about(s, 'L1').replace('Gleichstrom', '')) && !about(s, 'D1'), `Spule und Diode desselben Reglers: eine Frage nach dem Strom statt zwei – ${s.nets.map(i => i.ask).join(' / ')}`)
  ok(s.by('L1').how === 'offen' && s.by('D1').how === 'offen' && unproven(s.by('D1')), 'beide bleiben offen, bis der Strom bekannt ist')
  const eta = (v: number, amps: number) => run([K('1:+VIN 2:GND'), ['U1', 'TPS54202DDCR', 'Package_TO_SOT_SMD:SOT-23-6', '1/GND:GND 2/SW:SW 3/VIN:+VIN 4/FB:FB 5/EN:EN 6/BOOT:BST'], ['L1', '10uH', 'Inductor_SMD:L_1210_3225Metric', '1:SW 2:+5V'], K('1:+5V 2:GND', 'J2')], { '+VIN': v, '+5V': 5 }, { '+5V': amps })
  ok(!/Wirkungsgrad/.test(about(eta(24, 1.5), 'U1')) && eta(24, 1.5).by('U1').basis!.hi! >= 5 * 1.5 * (1 / 0.88 - 1), `Wirkungsgrad im abgelesenen Bereich: keine Frage, 88 % liegen im Bereich (${says(eta(24, 1.5).by('U1'))})`); ok(/Wirkungsgrad/.test(about(eta(6, 1.5), 'U1')), 'außerhalb der Kurve (6 V Eingang): wird gefragt')
}
console.log('Bauteile ohne Frage')
{
  const r = run([K('1:L 2:N'), ['R1', '200k', R6, '1:L 2:P1'], ['T1', 'ZMPT101B', 'Transformer_THT:ZMPT101B', '1:P1 2:N 3:S1 4:GND'], ['R2', '100', R6, '1:S1 2:GND'], K('1:S1 2:GND', 'J2')])
  ok(resolvePart(r.b.footprints.find(f => f.ref === 'T1')!, classify(r.b.footprints.find(f => f.ref === 'T1')!), {}).cls !== 'mosfet' && !about(r, 'T1') && r.by('T1').basis!.hi! <= 0.05, `Messwandler mit der Kennung T ist kein Transistor: ${says(r.by('T1'))}`)
  const t = run([K('1:+3V3 2:GND'), ['R1', '10k', R6, '1:+3V3 2:NTC'], ['RT1', 'NCP18XH103F03RB', R6, '1:NTC 2:GND'], ['U1', 'STM32F103C8T6', 'Package_QFP:LQFP-48', '1/VDD:+3V3 2/VSS:GND 3/PA0:NTC']], { '+3V3': 3.3 })
  ok(!about(t, 'RT1') && t.by('RT1').how !== 'offen' && t.by('RT1').basis!.hi! < 0.05, `Heißleiter am Teiler: ${says(t.by('RT1'))}`)
  const c = run([K('1:+5V 2:GND'), ['RT1', 'KNTC0603/10KF3950', R6, '1:GND 2:NTC'], ['U1', 'BQ24074RGTR', 'Package_DFN_QFN:QFN-16', '13/IN:+5V 8/VSS:GND 1/TS:NTC 2/BAT:VBAT 10/OUT:VSYS'], K('1:VBAT 2:GND', 'J2')], { '+5V': 5 })
  ok(!about(c, 'RT1') && !c.by('RT1').vague && c.by('RT1').basis!.hi! < 0.01, `Heißleiter am Messanschluss eines Laders: ${says(c.by('RT1'))}`)
  const z = run([K('1:+12V 2:GND'), ['R1', '6.8k', R6, '1:+12V 2:REF'], ['U1', 'TL431BIDBZR', 'Package_TO_SOT_SMD:SOT-23', '1/K:REF 2/REF:REF 3/A:GND']], { '+12V': 12 })
  ok(!about(z, 'U1') && z.by('U1').basis!.hi! < 0.025 && z.by('U1').basis!.hi! >= 0.0034, `Einstellbare Z-Diode: begrenzt durch den Vorwiderstand, ${says(z.by('U1'))}`)
  const hf = (value: string, sw = false) => run([K('1:+3V3 2:GND'), ['U1', 'XYRF62', 'Package_DFN_QFN:QFN-24', sw ? '1/VDD:+3V3 2/GND:GND 3/SW:A' : '1/VDD:+3V3 2/GND:GND 3/RFO:A'], ['L1', value, L4, '1:A 2:B'], ['C1', '3.3pF', C6, '1:B 2:GND'], ['J2', 'U.FL', 'Connector_Coaxial:U.FL', '1:B 2:GND']], { '+3V3': 3.3 })
  ok(!about(hf('LQW15AN15NG00D'), 'L1') && hf('LQW15AN15NG00D').by('L1').how !== 'offen', `Spule am Funkausgang: ${says(hf('LQW15AN15NG00D').by('L1'))}`)
  ok(unproven(hf('4.7uH').by('L1')) && unproven(hf('100nH', true).by('L1')) && !unproven(hf('LQW15AN15NG00D').by('L1')), 'eine Speicherdrossel und eine kleine Spule an einem Schaltknoten bleiben ungeprüft')
}
{
  const iso = (load: P[]) => run([K('1:+5V 2:GND'), ['U1', 'F0505S-1WR3', 'Converter_DCDC:SIP-4', '1/GND:GND 2/VIN:+5V 3/0V:GNDI 4/+VO:VISO'], ...load], { '+5V': 5 })
  const r = iso([['U2', 'HT7333-A', 'Package_TO_SOT_SMD:SOT-89-3', '1/GND:GNDI 2/VIN:VISO 3/VOUT:V33I'], ['U3', '74HC14D', 'Package_SO:SOIC-14', '14/VCC:V33I 7/GND:GNDI 1/1A:X 2/1Y:Y']])
  ok(!/Welche Spannung liegt an VISO/.test(about(r, 'U2')) && r.by('U1').how === 'grob' && r.by('U1').basis!.hi! > r.by('U1').w!, `isolierter Wandler: Ausgang aus dem Namen, Verlust aus den Verbrauchern: ${says(r.by('U1'))}`)
  const o = iso([K('1:VISO 2:GNDI', 'J2')]); ok(o.by('U1').how === 'offen' && /strom/i.test(about(o, 'U1')), `Last hinter einer Klemme bleibt offen und wird gefragt: ${about(o, 'U1')}`)
}
console.log('Nicht gefragt, mit Grund')
{
  const r = run([K('1:+3V3 2:GND'), ['R1', '1k', R6, '1:+3V3 2:LED'], ['D1', 'LED grün', 'LED_SMD:LED_0603_1608Metric', '1/K:GND 2/A:LED'], ['U1', 'CA-IS3082WX', 'Package_SO:SOIC-16W_7.5x10.3mm_P1.27mm', '1/VDDA:+3V3 2/GNDA:GND 3/RO:RO 9/GNDB:GND 16/VDDB:+3V3']], { '+3V3': 3.3 })
  ok(r.skips.length > 0 && r.skips.every(q => !q.input.ask && /Obergrenze|ändert die Temperatur/.test(q.input.source!)), `${r.skips.length} Einträge nennen den Grund, etwa: ${r.skips[0]?.input.source}`)
  const all = [...r.asks, ...r.skips].flatMap(q => q.refs); ok(new Set(all).size === all.length, 'kein Bauteil steht zugleich als Frage und als nicht gefragt da')
  ok(r.skips.every(q => q.refs.every(x => r.by(x).how !== 'offen' && !r.by(x).vague && (r.by(x).basis!.limits ?? []).some(l => /^Nicht gefragt/.test(l)))), 'nur Bauteile mit belegter Obergrenze, der Grund steht auch an der Rechnung')
  const hot = run([K('1:+24V 2:GND'), ['U1', 'L7805CV', 'Package_TO_SOT_THT:TO-220-3_Vertical', '1/IN:+24V 2/GND:GND 3/OUT:+5V'], K('1:+5V 2:GND', 'J2')], { '+24V': 24, '+5V': 5 })
  ok([...hot.asks.flatMap(q => q.refs)].includes('U1') && !hot.skips.some(q => q.refs.includes('U1')), `was heiß werden kann, wird weiter gefragt: ${about(hot, 'U1')}`)
}
console.log('Ohne bekannten Strom gibt es keine Obergrenze')
{
  // Freilaufdiode an einer Last, deren Strom niemand kennt: 0 W gelten nur ohne PWM, die Frage danach bleibt
  const SOT23 = 'Package_TO_SOT_SMD:SOT-23', SMA = 'Diode_SMD:D_SMA', fly = (load: P, amps: Record<string, number> = {}): P[] => [K('1:+12V 2:GND'), ['Q1', 'AO3400A', SOT23, '1/G:EIN 2/S:GND 3/D:LAST'], ['D1', 'SS34', SMA, '1/K:+12V 2/A:LAST'], load, K('1:EIN 2:GND', 'J3')], M = K('1:+12V 2:LAST', 'J2')
  const free = run(fly(M), { '+12V': 12 }), pwm = (r: ReturnType<typeof run>, user: Record<string, number> = {}) => partQuestions(r.b.footprints, autoPowers({ board: r.b, pkgs: new Map(r.b.footprints.map(f => [f.ref, classify(f)])), loss: lossOf(r.b), user }), user).some(q => !isNotAsked(q) && q.refs.includes('D1') && /PWM/.test(q.input.ask ?? ''))
  ok(pwm(free) && !free.by('D1').skip && unproven(free.by('D1')), `Laststrom unbekannt: nach der PWM gefragt, keine Entwarnung (${says(free.by('D1'))}; ${free.by('D1').skip ?? 'kein Grund'})`); ok(pwm(free, { Q1: 0.5 }), 'auch wenn am Transistor nur Watt eingetragen sind')
  ok(!stressTest(free.b).probes.some(p => p.state === 'hält' && /Temperatur/.test(p.title)) && stressTest(free.b).probes.some(p => /Temperatur/.test(p.title) && p.refs?.includes('D1') && p.state === 'nicht geprüft'), 'die Belastungsprobe nennt die Diode als nicht geprüft')
  const big = run(fly(M), { '+12V': 12 }, { LAST: 3 }); ok(pwm(big) && big.by('D1').basis!.hi! > 1, `3 A bekannt: gefragt, bis ${big.by('D1').basis!.hi} W`); const small = run(fly(M), { '+12V': 12 }, { LAST: 0.02 }); ok(!pwm(small) && !!small.by('D1').skip && small.by('D1').basis!.hi! > 0, `20 mA bekannt: entfällt mit Obergrenze (${small.by('D1').skip})`)
  // Ein Mindeststrom fließt sicher, nach oben belegt er nichts: weder an der kleinen Spule noch an der Diode
  const coilB = run([K('1:+12V 2:GND'), ['L1', '100nH', L4, '1:+12V 2:V1'], ['C1', '10uF', C6, '1:V1 2:GND'], K('1:V1 2:GND', 'J2')], { '+12V': 12, V1: 12 }).b, leastOf = (b: Board, ref: string, net: string, a: number) => autoPowers({ board: b, pkgs: new Map(b.footprints.map(f => [f.ref, classify(f)])), loss: lossOf(b), currents: new Map([[b.nets.indexOf(net), { current: a, from: 'schaltung' as const, least: true as const }]]) }).find(x => x.ref === ref)!
  const lc = leastOf(coilB, 'L1', 'V1', 0.01), ld = leastOf(free.b, 'D1', 'LAST', 0.01); ok(unproven(lc) && !lc.skip && !/höchstens 40 mA/.test(lc.note), `Spule mit mindestens 10 mA: ungeprüft (${says(lc)})`); ok(unproven(ld) && !ld.skip, `Freilaufdiode mit mindestens 10 mA: ungeprüft (${says(ld)})`)
  const isoB = run([K('1:+5V 2:GND'), ['U1', 'F0505S-1WR3', 'Converter_DCDC:SIP-7', '1/VIN:+5V 2/GND:GND 5/0V:GNDI 6/+VO:VISO'], K('1:VISO 2:GNDI', 'J2')], { '+5V': 5 }).b, li = leastOf(isoB, 'U1', 'VISO', 0.01); ok(unproven(li) && !li.skip && li.basis?.hi === undefined, `isolierter Wandler mit mindestens 10 mA: ungeprüft (${says(li)})`)
  // Überall: Wer nicht fragt, nennt eine Obergrenze über 0 W, oder das Bauteil sperrt nachweislich
  const files = ['demo.kicad_pcb'].map(f => importBoard(f, new Uint8Array(readFileSync(new URL(`../resources/${f}`, import.meta.url))))), bad: string[] = []; let n = 0
  for (const b of [...files, ...['motor', 'buck', 'lagen4', 'pixel'].map(x => muster(x).board), free.b, big.b, small.b]) for (const a of autoPowers({ board: b, pkgs: new Map(b.footprints.map(f => [f.ref, classify(f)])), loss: lossOf(b) })) if (a.skip) { n++; if (!(a.basis?.hi! > 0) || /höchstens 0 [mµ]?W/.test(a.skip)) bad.push(`${b.name} ${a.ref}: ${a.skip}`) }
  ok(n > 5 && !bad.length, `${n} nicht gefragte Bauteile: jedes mit einer Obergrenze über 0 W ${bad.join('; ')}`)
}
console.log('Im Zweifel fragen')
{
  const opto = (pad: string[], more: P[]) => run([K('1:+5V 2:GND'), ['U1', 'PC817X3CSP9F', 'Package_DIP:SMDIP-4_W9.53mm', pad.join(' ')], ...more], { '+5V': 5 }), pin4 = ['1:LED', '2:GND', '3:GND', '4:OUT'], rs: P[] = [['R1', '470', R6, '1:+5V 2:LED'], ['R2', '10k', R6, '1:+5V 2:OUT']]
  const on = opto(pin4, rs); ok(!about(on, 'U1') && !unproven(on.by('U1')), `Optokoppler der Reihe 817 ohne Anschlussnamen: aus den Widerständen davor (${says(on.by('U1'))})`); const names = opto(['1/AN:LED', '2/CAT:GND', '3/EM:GND', '4/COL:OUT'], rs); ok(names.by('U1').basis!.hi === on.by('U1').basis!.hi, 'mit den Kurznamen AN, CAT, EM, COL dasselbe'); const raw = opto(pin4, rs.slice(1).concat([K('1:LED 2:GND', 'J2')])); ok(!!about(raw, 'U1') && /vor der LED/.test(raw.by('U1').note), `ohne Widerstand vor der LED: gefragt (${says(raw.by('U1'))})`)
  const W = 'Package_SO:SOIC-16W_7.5x10.3mm_P1.27mm', bus = (n: number, v = '5'): P[] => [K(`1:+${v}V 2:GND`), ...Array.from({ length: n }, (_, i): P => [`U${i + 1}`, 'CA-IS3082WX', W, `1/VDDA:+${v}V 2/GNDA:GND 3/RO:RO${i} 9/GNDB:GND 16/VDDB:+${v}V`])]
  const hot = (b: Board) => stressTest(b, { ambient: 40 }).probes.filter(p => /Temperatur/.test(p.title)), at40 = (r: ReturnType<typeof run>) => { const a = autoPowers({ board: r.b, pkgs: new Map(r.b.footprints.map(f => [f.ref, classify(f)])), loss: lossOf(r.b), ambient: 40 }); return { a, asks: partQuestions(r.b.footprints, a, {}).filter(q => !isNotAsked(q)).flatMap(q => q.refs), skip: a.filter(x => x.skip).map(x => x.ref) } }
  // Blanke Platine ohne Kupfer: Die Wärmerechnung kommt mit der Obergrenze über 125 °C
  const four = run(bus(4), { '+5V': 5 }), f4 = at40(four); ok(['U1', 'U2', 'U3', 'U4'].every(r => f4.asks.includes(r)) && hot(four.b).some(p => p.value !== undefined && p.limit !== undefined && p.state === 'nicht geprüft'), `vier Bausteine auf blanker Platine: gefragt, weil sie mit der Obergrenze zu heiß würden (${f4.asks.join(', ')})`)
  for (const n of [1, 2, 4]) for (const v of ['3.3', '5']) { const r = run(bus(n, v), { [`+${v}V`]: +v }), q = at40(r), over = hot(r.b).filter(p => /genaue Verlustleistung/.test(p.missing ?? '')).flatMap(p => p.refs ?? []); ok(!over.some(x => q.skip.includes(x)), `${n} × an ${v} V: kein Teil gilt als „nicht gefragt“, dessen Leistung die Wärmerechnung vermisst`) }
  const sn = run([K('1:+5V 2:GND'), ['U1', 'SN75176BDR', 'Package_SO:SOIC-8', '8/VCC:+5V 5/GND:GND 6/A:A 7/B:B 3/DE:+5V 2/RE:GND 1/R:RO 4/D:DI'], ['R1', '120', R6, '1:A 2:B'], K('1:A 2:B', 'J2')], { '+5V': 5 })
  ok(!/höchstens/.test(sn.by('U1').skip ?? '') || sn.by('U1').basis!.hi! >= 0.2, `Bus-Treiber: nicht das Doppelte des üblichen Werts als Obergrenze (${says(sn.by('U1'))})`); ok(!hot(sn.b).some(p => p.state === 'hält' && p.refs?.includes('U1')), 'ein typischer Wert gilt nie als geprüfte Temperatur')
  const mcu = run([K('1:+3V3 2:GND'), ['U1', 'RP2040', 'Package_DFN_QFN:QFN-56', '1/IOVDD:+3V3 57/GND:GND 2/GPIO0:X']], { '+3V3': 3.3 }); ok(!mcu.by('U1').skip && !!about(mcu, 'U1'), `Mikrocontroller auf blanker Platine: mit der Obergrenze über seiner Grenze, wird gefragt (${about(mcu, 'U1').slice(0, 60)})`)
  const op = run([K('1:+24V 2:GND'), ['U1', 'OPA541AP', 'Package_SO:SOIC-8', '7/V+:+24V 4/V-:GND 3/IN+:A 2/IN-:B']], { '+24V': 24 }); ok(!op.by('U1').skip && !/höchstens/.test(op.by('U1').note) && !!about(op, 'U1'), `Leistungsverstärker ohne eigene Daten: üblich heißt nicht höchstens (${says(op.by('U1'))})`)
  const tr = (value: string, descr: string, amps: Record<string, number> = {}) => { let b: Board = schaltung([K('1:+48V 2:GND'), ['T1', value, 'Transformer_THT:Trafo', '1:+48V 2:LAST 3:S1 4:GND'], K('1:LAST 2:GND', 'J2'), ['R1', '10', R6, '1:S1 2:GND']], amps); b.footprints.find(f => f.ref === 'T1')!.props = { Description: descr }; b = setNetVoltageTool(b, { net: '+48V', volts: 48 }).board; const a = autoPowers({ board: b, pkgs: new Map(b.footprints.map(f => [f.ref, classify(f)])), loss: lossOf(b) }); return { b, t: a.find(x => x.ref === 'T1')!, q: partQuestions(b.footprints, a, {}).some(q => !isNotAsked(q) && q.refs.includes('T1')) } }
  const netz = tr('BV EI 304 2050', 'Voltage Transformer 230V 12V 10VA'); ok(netz.q && unproven(netz.t) && netz.t.w! >= 2 && netz.t.w! <= 5, `Netztrafo mit 10 VA: nach seiner Leistung, ungeprüft (${says(netz.t)})`); ok(!hot(netz.b).some(p => p.state === 'hält' && p.refs?.includes('T1')), 'und keine Entwarnung')
  const ct = tr('CST7030-100LB', 'Current Transformer', { '+48V': 20, LAST: 20 }); ok(ct.q && ct.t.how === 'offen', 'Stromwandler mit 20 A auf der Primärseite: offen und gefragt'); const zm = tr('ZMCT103C', '', { '+48V': 5, LAST: 5 }); ok(zm.q && zm.t.how === 'offen', 'auch bei bekannter Reihe, wenn ein Strom eingetragen ist')
  const sp = run([K('1:+12V 2:GND'), ['L1', '100nH', L4, '1:+12V 2:V1'], ['C1', '10uF', C6, '1:V1 2:GND'], K('1:V1 2:GND', 'J2')], { '+12V': 12, V1: 12 }, { '+12V': 3, V1: 3 }); ok(!sp.by('L1').skip && !!about(sp, 'L1') && unproven(sp.by('L1')), `kleine Spule zwischen Klemmen mit 3 A: nach dem Widerstand gefragt (${about(sp, 'L1')})`)
  const du = (neg: string) => run([K('1:+5V 2:GND'), ['U1', 'A0505S-1WR3', 'Converter_DCDC:SIP-7', '1/VIN:+5V 2/GND:GND 4/-VO:VNEG 5/0V:GNDI 6/+VO:VISO'], K('1:VISO 2:GNDI', 'J2'), ...(neg ? [K(`1:VNEG 2:GNDI`, 'J3')] : [])], { '+5V': 5 }, { VISO: 0.1, ...(neg === 'i' ? { VNEG: 0.1 } : {}) }); ok(Math.abs(du('i').by('U1').basis!.hi! - 0.638) < 0.01, `isolierter Wandler mit zwei Ausgängen: beide zählen (${says(du('i').by('U1'))})`)
  ok(du('x').by('U1').how === 'offen' && /VNEG/.test(about(du('x'), 'U1')), `Last am Minusausgang nicht bekannt: danach gefragt (${about(du('x'), 'U1')})`); ok(isoModule(N('E0505S-1WR3'))?.dual && !isoModule(N('F0505S-1WR3'))?.dual, 'Reihe E hat zwei Ausgänge, Reihe F einen')
}
console.log(failed ? `\n${failed} FEHLER` : '\nalles ok'); process.exit(failed ? 1 : 0)
