// Auslastung der Bauteile (review/derating.ts):  npx tsx tests/derating.ts
// Je Prüfung ein gutes und ein schlechtes Bauteil sowie der Fall „nicht geprüft". Sollwerte sind von Hand gerechnet (Rechenweg im Text).
import { avrVmin } from '../src/core/review/power'
import { partChecks } from '../src/core/parts/partChecks'
import { classify } from '../src/core/packages'
import { coveredByReview, DERATING, deratingChecks, diodeLimits, fetNets, limitCtx, limitFindings, resPowerAt, show, type LimitCheck } from '../src/core/review/derating'
import { designReview } from '../src/core/review/review'
import { emptyBoard } from '../src/core/schematic/toBoard'
import { rulesOf } from '../src/core/rules'
import type { Board, Footprint, Pad } from '../src/core/model'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const near = (a: number | undefined, b: number, rel = 0.005) => a !== undefined && Math.abs(a - b) <= rel * Math.abs(b)
type PartDef = [ref: string, value: string, pads: Record<string, string>, opt?: { lib?: string; props?: Record<string, string>; pins?: Record<string, string>; thru?: boolean }]
let y = 0
export function build(nets: string[], parts: PartDef[], currents: Record<string, number> = {}): Board {
  const b = emptyBoard('t', 80, 60); b.nets = ['', ...nets]
  for (const [ref, value, pads, opt] of parts) {
    y += 2
    const ps: Pad[] = Object.entries(pads).map(([num, net], i) => ({ num, type: opt?.thru ? 'thru' : 'smd', shape: 'rect', at: { x: 5 + i, y }, local: { x: i, y: 0 }, rot: 0, size: { x: 0.6, y: 0.6 }, rratio: 0, ...(opt?.thru ? { drill: { d: 0.3 } } : {}), layers: ['F.Cu', 'F.Mask'], net: net ? b.nets.indexOf(net) : 0, ...(opt?.pins?.[num] ? { pin: opt.pins[num] } : {}) }) as Pad)
    b.footprints.push({ ref, value, lib: opt?.lib ?? '', at: { x: 5, y }, rot: 0, side: 'top', pads: ps, graphics: [], localGraphics: [], texts: [], models: [], props: opt?.props ?? {}, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: !!opt?.thru } as Footprint)
  }
  if (Object.keys(currents).length) b.rules = { ...rulesOf(b), netCurrent: currents }
  return b
}
const one = (b: Board, rule: string, ref?: string): LimitCheck | undefined => deratingChecks(b).find(x => x.rule === rule && (!ref || x.ref === ref))
const is = (b: Board, rule: string, state: string, msg: string, ref?: string) => { const x = one(b, rule, ref); ok(x?.state === state, `${msg} → ${x?.state ?? 'keine Prüfung'}${x?.value !== undefined ? ` (${show(x.value, x.unit)}${x.limit ? ` von ${show(x.limit, x.unit)}` : ''})` : ''}`); return x }
const C = 'Capacitor_SMD:C_1206_3216Metric', E = 'Capacitor_SMD:CP_Elec_6.3x7.7', T = 'Capacitor_Tantalum_SMD:CP_EIA-3528-21_Kemet-B', R = (s: string) => `Resistor_SMD:R_${s}_${{ '0402': '1005', '0805': '2012', '1206': '3216', '2512': '6332' }[s]}Metric`, SOT = 'Package_TO_SOT_SMD:SOT-23'

console.log('Kondensatoren: Spannung, Restkapazität, Polung')
{
  const cap = (value: string, lib: string, net = '+12V', pads?: Record<string, string>) => build([net, 'GND'], [['C1', value, pads ?? { 1: net, 2: 'GND' }, { lib }]])
  is(cap('1u 25V', C), 'derate-keramik', 'ok', '12 V an 25-V-Keramik (48 %)')
  is(cap('1u 25V', C, '+24V'), 'derate-keramik', 'warn', '24 V an 25-V-Keramik (96 %)')
  is(cap('1u 16V', C, '+24V'), 'derate-keramik', 'error', '24 V an 16-V-Keramik')
  const open = is(cap('1u', C), 'derate-keramik', 'unknown', 'ohne Nennspannung')
  ok(open?.missing === 'Nennspannung fehlt' && !!open.inputs.find(i => i.ask), 'fehlende Nennspannung wird als Frage geführt')
  is(cap('100u 16V', E), 'derate-elko', 'ok', '12 V am 16-V-Elko (75 %)')
  is(cap('100u 16V', E, '+15V'), 'derate-elko', 'warn', '15 V am 16-V-Elko (94 %)')
  is(cap('10u 16V', T, '+5V'), 'derate-tantal', 'ok', '5 V am 16-V-Tantal (31 %)')
  is(cap('10u 16V', T), 'derate-tantal', 'warn', '12 V am 16-V-Tantal (75 %, erlaubt 50 %)')
  is(cap('10u 10V', T), 'derate-tantal', 'error', '12 V am 10-V-Tantal')
  is(cap('10u 25V X7R', C, '+5V'), 'derate-bias', 'ok', '10 µF 1206 an 5 V behält über 50 %')
  is(cap('10u 25V X7R', 'Capacitor_SMD:C_0805_2012Metric'), 'derate-bias', 'warn', '10 µF 0805 an 12 V verliert mehr als die Hälfte')
  is(cap('100u 25V', E), 'cap-polarity', 'ok', 'Plus (Pad 1 der KiCad-Bibliothek) an +12 V')
  is(cap('100u 25V', E, '+12V', { 1: 'GND', 2: '+12V' }), 'cap-polarity', 'error', 'Elko verpolt')
  is(cap('100u 25V', 'Eigene:ELKO_8MM', '+12V', { 1: 'GND', 2: '+12V' }), 'cap-polarity', 'warn', 'Pluspol nicht gekennzeichnet und Pad 1 an Masse: nur Warnung')
  // Plus an einer negativen Schiene, deren Wert niemand eingetragen hat
  const vn = (plus: string, minus: string, other = 'VP') => build([plus, minus, other], [['C1', '100u 50V', { 1: plus, 2: minus }, { lib: E }], ['J1', 'Klemme', { 1: plus, 2: minus, 3: other }]])
  is(vn('VN', 'GND'), 'cap-polarity', 'warn', 'Plus an VN, Minus an Masse: verpolt'); is(vn('GND', 'VN'), 'cap-polarity', 'ok', 'Plus an Masse, Minus an VN'); is(vn('VPOS_X', 'GND', 'Y'), 'cap-polarity', 'ok', 'Plus an einer Schiene ohne Wert, keine negative auf der Platine')
  for (const n of ['VMOT', 'VIN', 'VBUS', 'VBAT', 'VM', 'VSYS', 'PVCC', 'VCC_MOT', '+VB', 'V+', 'VCC']) { is(vn('GND', n, '-12V'), 'cap-polarity', 'warn', `Minus an ${n}, Plus an Masse: verpolt, auch neben -12 V`); is(vn(n, 'GND', '-12V'), 'cap-polarity', 'ok', `Plus an ${n} neben -12 V`) }
  is(vn('VMOT', 'VSS_NEG', 'Y'), 'cap-polarity', 'unknown', 'zwei Schienen ohne Wert: nicht geprüft'); is(vn('GND', 'VOUT_B', '-12V'), 'cap-polarity', 'unknown', 'Name ohne Vorzeichen neben -12 V: nicht geprüft')
  for (const n of ['VSS_NEG', 'VSS_MINUS', 'NEG_VSS', 'AVSS_NEG']) { is(vn(n, 'GND', 'Y'), 'cap-polarity', 'warn', `Plus an ${n}, Minus an Masse: verpolt`); is(vn('GND', n, 'Y'), 'cap-polarity', 'ok', `Plus an Masse, Minus an ${n}`) }
  is(vn('VN', 'GND', 'Y'), 'cap-polarity', 'unknown', 'Plus an VN ohne VP daneben: Der Name kann eine negative Schiene meinen, nicht geprüft'); is(vn('GND', 'VN', 'Y'), 'cap-polarity', 'unknown', 'Minus an VN ohne VP daneben: nicht geprüft')
  is(build(['X1', 'VN', 'GND', 'VP'], [['C1', '100u 50V', { 1: 'X1', 2: 'GND' }, { lib: E }], ['J1', 'Klemme', { 1: 'X1', 2: 'VN', 3: 'GND', 4: 'VP' }]]), 'cap-polarity', 'unknown', 'unbekanntes Netz neben einer negativen Schiene: nicht geprüft', 'C1')
  is(cap('100u 25V', 'Eigene:ELKO_8MM', '+12V', { '-': 'GND', '+': '+12V' }), 'cap-polarity', 'ok', 'Pads mit + und − benannt')
  ok(limitFindings(deratingChecks(cap('10u 25V X7R', 'Capacitor_SMD:C_0805_2012Metric')), { id: 'x', name: 'x' }).every(f => f.rule !== 'derate-bias'), 'Restkapazität meldet nur physics.ts, nicht doppelt')
}

console.log('Widerstände: Spannung je Baugröße, Leistung bei Temperatur, Ladeimpuls')
{
  // Yageo RC_L V.12 Tabelle 2: 0805 150 V, 1206 200 V. 230-V-Netz + 10 % = 253 V
  const mains = (n: number, size: string) => build(['L', 'N', ...Array.from({ length: n - 1 }, (_, i) => `Z${i}`)], [['J1', '230V AC L/N', { 1: 'L', 2: 'N' }, { thru: true }], ...Array.from({ length: n }, (_, i): PartDef => [`R${i + 1}`, '470k', { 1: i ? `Z${i - 1}` : 'L', 2: i === n - 1 ? 'N' : `Z${i}` }, { lib: R(size) }])])
  const a = is(mains(1, '0805'), 'derate-rvolt', 'error', 'ein 0805 direkt an 230 V')
  ok(near(a?.value, 253) && a?.limit === 150, '253 V gegen 150 V')
  const b = is(mains(2, '0805'), 'derate-rvolt', 'warn', 'zwei 0805 in Reihe an 230 V')
  ok(near(b?.value, 126.5), 'je Widerstand die Hälfte: 126,5 V')
  const c = is(mains(3, '0805'), 'derate-rvolt', 'ok', 'drei 0805 in Reihe an 230 V')
  ok(near(c?.value, 253 / 3), 'je Widerstand ein Drittel: 84,3 V')
  const chain = build(['+24V', 'M', 'GND'], [['R1', '1k', { 1: '+24V', 2: 'M' }, { lib: R('0805') }], ['R2', '3k', { 1: 'M', 2: 'GND' }, { lib: R('0805') }]])
  // R2: 24 V · 3/4 = 18 V, 18²/3000 = 108 mW an 125 mW
  const p = is(chain, 'derate-rpower', 'warn', '24-V-Teiler 1k/3k, R2 mit 108 von 125 mW', 'R2')
  ok(near(p?.value, 0.108) && near(p?.limit, 0.125), 'Leistung 18²/3000 = 108 mW gegen 1/8 W')
  is(build(['+5V', 'GND'], [['R1', '10k', { 1: '+5V', 2: 'GND' }, { lib: R('0402') }]]), 'derate-rpower', 'ok', '10 kΩ an 5 V: 2,5 mW')
  is(build(['+12V', 'GND'], [['R1', '100', { 1: '+12V', 2: 'GND' }, { lib: R('2512') }]]), 'derate-rpower', 'error', '100 Ω an 12 V: 1,44 W im 2512 (1 W)')
  ok(near(resPowerAt(0.125, 70), 0.125) && near(resPowerAt(0.125, 112.5), 0.0625) && resPowerAt(0.125, 155) === 0, 'zulässige Leistung: 70 °C voll, 112,5 °C halb, 155 °C null')
  const hot = deratingChecks(chain, { profile: { ambient: 112.5 } }).find(x => x.rule === 'derate-rpower' && x.ref === 'R2')
  ok(hot?.state === 'error', 'derselbe Teiler bei 112,5 °C Umgebung: überlastet')
  const pull = is(build(['+3V3', 'INT_3V3'], [['R1', '10k', { 1: '+3V3', 2: 'INT_3V3' }, { lib: R('0402') }]]), 'derate-rvolt', 'ok', 'Pull-up an „INT_3V3"'); ok(near(pull?.value, 3.3), 'zählt mit 3,3 V (Signal auf Masse), nicht mit 0 V')
  is(build(['+5V', '+5V_LAST'], [['R1', '0.1', { 1: '+5V', 2: '+5V_LAST' }, { lib: R('2512') }]]), 'derate-rpower', 'unknown', 'Messwiderstand zwischen gleichen Schienen ohne Strom')
  is(build(['+5V', '+5V_LAST'], [['R1', '0.1', { 1: '+5V', 2: '+5V_LAST' }, { lib: R('2512') }]], { '+5V': 2, '+5V_LAST': 2 }), 'derate-rpower', 'ok', 'Messwiderstand 0,1 Ω mit 2 A: 0,4 W von 1 W')
  // Ladeimpuls: 12 V über 1 Ω in 100 µF: 144 W Spitze; 10 Ω 2512: 14,4 W > 6,25 · 1 W; 47 Ω 2512: 3,1 W ≤ 6,25 W
  const pulse = (r: string) => build(['+12V', 'X', 'GND'], [['R1', r, { 1: '+12V', 2: 'X' }, { lib: R('2512') }], ['C1', '100u 25V', { 1: 'X', 2: 'GND' }, { lib: E }]])
  is(pulse('47'), 'derate-rpulse', 'ok', 'Ladewiderstand 47 Ω 2512 an 12 V')
  is(pulse('10'), 'derate-rpulse', 'unknown', 'Ladewiderstand 10 Ω: nur mit Impulskennlinie zu beurteilen')
}

console.log('Halbleiter: Sperrspannung, Gate, Strom, Schutzdiode')
{
  const low = (v: string, mpn: string, i?: number) => build([v, 'OUT', 'GND', 'G', '+3V3'], [['Q1', mpn, { 1: 'G', 2: 'GND', 3: 'OUT' }, { lib: SOT }], ['L1', '100u', { 1: v, 2: 'OUT' }], ['U1', 'STM32G030', { 1: '+3V3', 2: 'GND', 3: 'G' }, { pins: { 1: 'VDD', 2: 'VSS', 3: 'PA1' } }]], i ? { OUT: i } : {})
  const a = is(low('+12V', 'AO3400'), 'derate-vds', 'ok', 'AO3400 (30 V) schaltet 12 V')
  ok(near(a?.value, 12) && a?.limit === 30, 'Sperrspannung kommt über die Last von der 12-V-Schiene')
  is(low('+24V', 'SI2302'), 'derate-vds', 'error', 'SI2302 (20 V) an 24 V')
  is(low('+24V', 'AO3400'), 'derate-vds', 'ok', 'AO3400 an 24 V: genau 80 %')
  is(low('+12V', 'AO3400'), 'derate-vgs', 'ok', 'Gate mit 3,3 V vom Controller, erlaubt ±12 V')
  is(low('+12V', 'AO3400'), 'derate-current', 'unknown', 'ohne eingetragenen Strom')
  is(low('+12V', 'AO3400', 2), 'derate-current', 'ok', '2 A durch AO3400 (5,7 A)')
  is(low('+12V', 'AO3400', 4), 'derate-current', 'warn', '4 A durch AO3400: unter 75 % des erlaubten Stroms, mit wenig Kupfer trotzdem zu heiß'); is(low('+12V', 'AO3400', 3), 'derate-current', 'ok', '3 A durch AO3400')
  // Mehr Strom darf nie milder beurteilt werden, auch nicht bei parallelen Transistoren (dort zählt der Strom je Transistor)
  const many = (mpn: string, n: number, i: number, lib = SOT) => build(['+12V', 'OUT', 'GND', 'G', '+3V3'], [...Array.from({ length: n }, (_, k): [string, string, Record<number, string>, { lib: string }] => [`Q${k + 1}`, mpn, { 1: 'G', 2: 'GND', 3: 'OUT' }, { lib }]), ['L1', '100u', { 1: '+12V', 2: 'OUT' }]], { OUT: i }), D2 = 'Package_TO_SOT_SMD:TO-263-2', cur = (b: Board) => one(b, 'derate-current', 'Q1')
  const rank = ['ok', 'warn', 'error']
  for (const [mpn, n, top, lib] of [['AO3400', 1, 8, SOT], ['AO3400', 2, 16, SOT], ['AO3400', 4, 30, SOT], ['2N7002', 2, 2, SOT], ['SSM3K2615R', 2, 6, SOT], ['IRF3205S', 1, 90, D2], ['IRF3205S', 2, 170, D2], ['IRLR7843', 2, 70, 'Package_TO_SOT_SMD:TO-252-2']] as [string, number, number, string][]) {
    const l = Array.from({ length: 80 }, (_, k) => rank.indexOf(cur(many(mpn, n, top * (k + 1) / 80, lib))!.state)); ok(l[0] === 0 && l[79] === 2 && l.every((x, k) => x >= 0 && (!k || x >= l[k - 1])), `${n}× ${mpn} bis ${top} A: Urteil wird mit dem Strom nur strenger (${l.join('')})`)
  }
  const two = cur(many('AO3400', 2, 6)), five = cur(many('AO3400', 2, 11)); ok(two?.state === 'ok' && near(two.value, 3) && /6 A auf 2 parallele/.test(two.detail ?? '') && five?.state === 'warn' && near(five.value, 5.5), `2× AO3400: gerechnet wird mit dem Strom je Transistor (${two?.value} und ${five?.value} A)`)
  // Was parallel liegt: gleiche Netze an Drain und Source, gemeinsame Ansteuerung (auch über eigene Gatewiderstände), nicht nur derselbe Text im Wert
  const pair = (a: string, b2: string, g1 = 'G', g2 = 'G', i = 8, more: PartDef[] = []) => build(['+12V', 'OUT', 'GND', 'G', 'GA', 'GB', 'H'], [['Q1', a, { 1: g1, 2: 'GND', 3: 'OUT' }, { lib: SOT }], ['Q2', b2, { 1: g2, 2: 'GND', 3: 'OUT' }, { lib: SOT }], ['L1', '100u', { 1: '+12V', 2: 'OUT' }], ...more], { OUT: i })
  const say = (b: Board) => { const x = cur(b)!; return `${x.state} ${x.value?.toFixed(2)} ${x.missing ?? ''}` }, own: PartDef[] = [['R1', '10', { 1: 'G', 2: 'GA' }], ['R2', '10', { 1: 'G', 2: 'GB' }]]
  ok(near(cur(pair('AO3400', 'AO3400A'))?.value, 4), `gleicher Typ, anderer Text im Wert: parallel (${say(pair('AO3400', 'AO3400A'))})`); ok(near(cur(pair('AO3400', 'AO3400', 'GA', 'GB', 8, own))?.value, 4), `eigene Gatewiderstände am selben Treiber: parallel (${say(pair('AO3400', 'AO3400', 'GA', 'GB', 8, own))})`)
  const apart = cur(pair('AO3400', 'AO3400', 'GA', 'GB', 8, [['R1', '10', { 1: 'G', 2: 'GA' }], ['R2', '10', { 1: 'H', 2: 'GB' }]])); ok(apart?.state === 'unknown' && /getrennt angesteuert/.test(apart.missing ?? ''), `getrennt angesteuert: nicht geprüft statt geteilt (${apart?.state}, ${apart?.missing})`)
  ok(cur(pair('AO3400', 'AO3400', 'GA', 'GB', 2, []))?.state === 'ok', 'getrennt angesteuert, einer allein trägt den Strom: in Ordnung')
  // AO3400 28 mΩ, SI2302 85 mΩ: 8 A teilen sich 6,02 zu 1,98
  ok(near(cur(pair('AO3400', 'SI2302'))?.value, 8 * 85 / 113, 0.01) && /nach RDS\(on\)/.test(cur(pair('AO3400', 'SI2302'))?.detail ?? ''), `verschiedene Typen: Strom nach RDS(on) geteilt (${say(pair('AO3400', 'SI2302'))})`)
  { const l = limitFindings(deratingChecks(many('AO3400', 2, 7.6)), { id: 'x', name: 'x' }).filter(f => f.rule === 'derate-current' && f.severity === 'warn'); ok(l.length === 1 && /^Q1, Q2 \(AO3400\)/.test(l[0].title), `gleiche Meldung an zwei parallelen Transistoren steht einmal da: ${l.map(f => f.title).join(' | ')}`) }
  // RθJA der TO-220-Typen gilt frei stehend und wird für den D²PAK nicht verdoppelt; der Text nennt keine Prüfplatine
  const d2 = cur(many('IRF3205S', 1, 9, D2)), d2hot = cur(many('IRF3205S', 1, 14, D2)); ok(d2?.state === 'ok' && d2hot?.state === 'warn' && /frei stehend/.test(d2hot.detail ?? '') && !/Prüfplatine/.test(d2hot.detail ?? ''), `D²PAK mit TO-220-Wert: ${d2?.state} bei 9 A, ${d2hot?.state} bei 14 A`)
  is(low('+12V', '2N7002', 2), 'derate-current', 'error', '2 A durch 2N7002 (0,3 A)')
  is(low('+12V', 'SSM3K2615R', 0.6), 'derate-current', 'ok', '0,6 A durch SSM3K2615R (2 A)'); is(low('+12V', 'SSM3K2615R', 1.4), 'derate-current', 'warn', '1,4 A durch SSM3K2615R: der Strom ist erlaubt, die Wärme nicht')
  // Gatetreiber an 12 V mit Ableitwiderstand nach Masse und Messwiderstand in der Source: Der Controller an 3,3 V hängt nur an GND mit und zählt nicht
  const drv = build(['+12V', 'GND', 'G', 'S', 'OUT', '+3V3', 'PWM'], [['Q1', 'AO3400', { 1: 'G', 2: 'S', 3: 'OUT' }, { lib: SOT }], ['R1', '10k', { 1: 'G', 2: 'GND' }], ['R2', '10m', { 1: 'S', 2: 'GND' }], ['U1', 'TC4427', { 6: '+12V', 3: 'GND', 7: 'G', 2: 'PWM' }], ['U2', 'STM32G030', { 1: '+3V3', 2: 'GND', 3: 'PWM' }]])
  ok(near(is(drv, 'derate-vgs', 'warn', 'AO3400 (±12 V) am 12-V-Gatetreiber')?.value, 12), 'Gate-Spannung = Versorgung des Treibers')
  const NC = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [i + 1, ''])), NC8 = NC(8)
  const cmp = (rdn?: string) => build(['+12V', 'GND', 'G', 'OUT', 'IN', 'REF'], [['Q1', 'AO3400', { 1: 'G', 2: 'GND', 3: 'OUT' }, { lib: SOT }], ['R1', '10k', { 1: '+12V', 2: 'G' }], ...(rdn ? [['R2', rdn, { 1: 'G', 2: 'GND' }] as PartDef] : []), ['U1', 'LM393', { ...NC8, 1: 'G', 2: 'IN', 3: 'REF', 4: 'GND', 8: '+12V' }]])
  ok(near(is(cmp('10k'), 'derate-vgs', 'ok', 'LM393 mit offenem Ausgang, Teiler 10k/10k')?.value, 6), 'Gate-Spannung aus dem Teiler: 6 V, nicht die Versorgung')
  ok(near(is(cmp(), 'derate-vgs', 'warn', 'LM393 nur mit Pull-up')?.value, 12), 'ohne Teiler liegt die volle Schiene am Gate')
  // Gatewiderstand zwischen Komparator und Gate: Er gehört nicht in den Teiler. 10k hoch, 10k nach Masse am Ausgang, 100 Ω davor
  const ser = (u: string, more: PartDef[], nets: string[] = []) => build(['+12V', 'GND', 'G', 'OUT', 'IN', 'REF', 'K', ...nets], [['Q1', 'AO3400', { 1: 'G', 2: 'GND', 3: 'OUT' }, { lib: SOT }], ['R3', '100', { 1: 'K', 2: 'G' }], ...more, ['U1', u, { ...NC8, 1: 'K', 2: 'IN', 3: 'REF', 4: nets.includes('-12V') ? '-12V' : 'GND', 8: '+12V' }]])
  const up: PartDef = ['R1', '10k', { 1: '+12V', 2: 'K' }], down: PartDef = ['R2', '10k', { 1: 'K', 2: 'GND' }]
  ok(near(is(ser('LM393', [up, down]), 'derate-vgs', 'ok', 'Teiler vor dem Gatewiderstand')?.value, 6), 'mit Gatewiderstand: weiter 6 V')
  ok(near(is(ser('LM393', [up, ['R2', '10k', { 1: 'G', 2: 'GND' }]]), 'derate-vgs', 'ok', 'Teiler hinter dem Gatewiderstand')?.value, 12 * 10 / 20.1, 0.02), 'Ableitwiderstand am Gate: 5,97 V')
  const vgs = (b: Board) => deratingChecks(b).filter(x => x.rule === 'derate-vgs')
  ok(vgs(ser('LM393', [])).every(x => x.state !== 'ok'), 'offener Ausgang ohne Pull-up: nicht geprüft, nicht in Ordnung'); ok(vgs(ser('LM393', [up, down], ['-12V'])).every(x => x.state !== 'ok'), 'negative Versorgung am Treiber: nicht in Ordnung')
  // Rückführung zum Eingang, zwei verbundene Ausgänge: Die Schiene darf dabei nicht unter den Tisch fallen
  const cmpr = (pads: Record<string, string>, more: PartDef[], rail: string) => build([rail, 'GND', 'G', 'OUT', 'IN', 'REF', 'K'], [['Q1', 'AO3400', { 1: 'G', 2: 'GND', 3: 'OUT' }, { lib: SOT }], ...more, ['U1', 'LM393', { ...NC8, ...pads, 4: 'GND', 8: rail }]])
  for (const [n, k, extra] of [['ohne', 'G', []], ['mit', 'K', [['R3', '100', { 1: 'K', 2: 'G' }] as PartDef]]] as [string, string, PartDef[]][]) {
    const hyst = vgs(cmpr({ 1: k, 2: 'REF', 3: 'IN' }, [['R1', '10k', { 1: '+24V', 2: k }], ['R4', '1M', { 1: k, 2: 'IN' }], ...extra], '+24V'))[0], win = vgs(cmpr({ 1: k, 7: k, 2: 'REF', 3: 'IN' }, [['R1', '10k', { 1: '+24V', 2: k }], ...extra], '+24V'))[0]
    ok(hyst?.state === 'error' && near(hyst.value, 24), `Hysterese ${n} Gatewiderstand: 24 V an ±12 V ist ein Fehler`); ok(win?.state === 'error' && near(win.value, 24), `Fensterkomparator ${n} Gatewiderstand: ebenso`)
  }
  ok(near(vgs(ser('LM3930', [up, down]))[0]?.value, 12), 'LM3930 ist kein LM393: volle Schiene')
  // Jeder Ausgang und Eingang einzeln, 24 V über den Pull-up: Am Ausgang ein Fehler, am Eingang keine Aussage über den Treiber
  const pin = (u: string, n: number, p: string, vcc: string, gnd: string, lib = '') => vgs(build(['+24V', 'GND', 'G', 'OUT'], [['Q1', 'AO3400', { 1: 'G', 2: 'GND', 3: 'OUT' }, { lib: SOT }], ['R1', '10k', { 1: '+24V', 2: 'G' }], ['U1', u, { ...NC(n), [gnd]: 'GND', [vcc]: '+24V', [p]: 'G' }, { lib }]]))[0]?.state
  for (const [u, n, outs, vcc, gnd] of [['LM393DR', 8, '1 7', '8', '4'], ['LM193', 8, '1 7', '8', '4'], ['LM293', 8, '1 7', '8', '4'], ['LM2903AVQDRQ1', 8, '1 7', '8', '4'], ['LM339', 14, '1 2 13 14', '3', '12'], ['LM139', 14, '1 2 13 14', '3', '12'], ['LM239', 14, '1 2 13 14', '3', '12'], ['LM2901', 14, '1 2 13 14', '3', '12'], ['LM339BRTER', 16, '13 14 15 16', '1', '12']] as const) {
    const o = outs.split(' '), rest = Array.from({ length: n }, (_, i) => String(i + 1)).filter(p => p !== vcc && p !== gnd && !o.includes(p)), at = (p: string) => pin(u, n, p, vcc, gnd)
    ok(o.every(p => at(p) === 'error') && rest.every(p => at(p) !== 'error' && at(p) !== 'ok'), `${u} mit ${n} Anschlüssen: Ausgänge ${outs}, Eingänge treiben nicht`)
  }
  ok(pin('LM393', 8, '7', '8', '4', 'Package_TO_SOT_THT:TO-99-8') === 'unknown' && pin('LM339', 20, '1', '3', '12') === 'unknown', 'anderes Gehäuse: Belegung unbekannt, nicht geprüft')
  // Negative Schiene am Gate: 100k an +5 V, 1k an −24 V ergibt −23,7 V
  const neg = (u: PartDef, extra: PartDef[] = []) => vgs(build(['+5V', '-24V', 'GND', 'G', 'OUT', 'X'], [['Q1', 'AO3400', { 1: 'G', 2: 'GND', 3: 'OUT' }, { lib: SOT }], ['R1', '100k', { 1: '+5V', 2: 'G' }], ['R2', '1k', { 1: 'G', 2: '-24V' }], ...extra, u]))[0]
  const n1 = neg(['U1', 'LM393', { ...NC8, 1: 'G', 4: 'GND', 8: '+5V' }]); ok(n1?.state === 'error' && near(n1.value, 24 - 29 / 101), `negative Schiene über einen Widerstand am Gate: ${n1?.value?.toFixed(1)} V an ±12 V ist ein Fehler`)
  ok(neg(['U1', 'LM393', { ...NC8, 1: 'G', 4: 'GND', 8: '+5V' }], [['R3', '10k', { 1: 'G', 2: 'X' }]])?.state === 'unknown' && neg(['U1', 'STM32G030', { 1: '+5V', 2: 'GND', 3: 'G' }])?.state === 'unknown', 'mit unbekanntem Netz oder anderem Treiber: nicht geprüft')
  {
    // Pull-up vor dem Gatewiderstand, dahinter 10k an −30 V: gesperrt −10 V, leitend −15 V. Es zählt der schlimmere Zustand
    const N = ['+12V', '-30V', '-24V', '+5V', 'GND', 'G', 'K', 'OUT'], Q: PartDef = ['Q1', 'AO3400', { 1: 'G', 2: 'GND', 3: 'OUT' }, { lib: SOT }], lm = (v: string): PartDef => ['U1', 'LM393', { ...NC8, 1: 'K', 4: 'GND', 8: v }]
    const both = vgs(build(N, [Q, ['R1', '1k', { 1: '+12V', 2: 'K' }], ['R3', '10k', { 1: 'K', 2: 'G' }], ['R2', '10k', { 1: 'G', 2: '-30V' }], lm('+12V')]))[0]; ok(both?.state === 'error' && near(both.value, 15), `leitender Ausgang ist der schlimmere Zustand: ${both?.value?.toFixed(1)} V`)
    const mcu = vgs(build(N, [Q, ['R3', '100', { 1: 'K', 2: 'G' }], ['R2', '1k', { 1: 'K', 2: '-24V' }], ['U1', 'STM32G030', { 1: '+5V', 2: 'GND', 3: 'K' }]]))[0]; ok(mcu?.state === 'unknown', 'negative Schiene vor dem Gatewiderstand: nicht geprüft')
    // Unbekannte Belegung stört nicht, wenn ein anderer Baustein treibt; nur die benutzten Pads genügen beim Achtpoler
    const drv2 = vgs(build(N, [Q, ['R1', '10k', { 1: 'G', 2: 'GND' }], ['U1', 'TC4427', { 6: '+12V', 3: 'GND', 7: 'G' }], ['U2', 'LM339', { INP: 'G', VCC: '+12V', GND: 'GND' }]]))[0]; ok(near(drv2?.value, 12) && drv2?.state === 'warn', 'Treiber an 12 V, ein Komparator misst mit')
    const half = vgs(build(['+24V', 'GND', 'G', 'OUT'], [Q, ['R1', '10k', { 1: '+24V', 2: 'G' }], ['U1', 'LM393', { 1: 'G', 4: 'GND', 8: '+24V' }, { lib: 'X:SOTO5_SO-8' }]]))[0]; ok(half?.state === 'error', 'Achtpoler mit nur den benutzten Pads')
  }
  // P-Kanal-Schalter an 24 V: Gate über R2 und NPN nach Masse, R1 = 100k Gate–Source
  const high = (v: string, mpn: string, r2: string, zen?: string) => build([v, 'OUT', 'GND', 'G', 'K', 'B'], [['Q1', mpn, { 1: 'G', 2: v, 3: 'OUT' }, { lib: SOT }], ['R1', '100k', { 1: v, 2: 'G' }], ['R2', r2, { 1: 'G', 2: 'K' }], ['Q2', 'MMBT3904', { 1: 'B', 2: 'GND', 3: 'K' }, { lib: SOT }], ...(zen ? [['D1', zen, { 1: v, 2: 'G' }] as PartDef] : [])])
  const g = is(high('+24V', 'AO3401', '1k'), 'derate-vgs', 'error', 'AO3401 (±12 V) an 24 V, Gate voll nach Masse', 'Q1')
  ok(near(g?.value, 24 * 100 / 101), 'Teiler 100k/1k: 23,8 V')
  is(high('+24V', 'AO3401', '220k'), 'derate-vgs', 'ok', 'Teiler 100k/220k: 7,5 V', 'Q1')
  is(high('+24V', 'AO3401', '1k', 'BZX84C10V0'), 'derate-vgs', 'ok', 'Z-Diode 10 V zwischen Gate und Source', 'Q1')
  is(high('+12V', 'AO3401', '1k'), 'derate-vgs', 'warn', 'AO3401 an 12 V: 11,9 von 12 V', 'Q1')
  // SOT-23-Belegung G S D, Drain über Messwiderstand
  const f = fetNets(limitCtx(low('+12V', 'AO3400')), low('+12V', 'AO3400').footprints[0]); ok(f.g === 4 && f.s === 3 && f.d === 2, 'SOT-23: 1 = Gate, 2 = Source, 3 = Drain')
  // Pinnamen nur Nummern: Die Belegung der Datenbank geht der üblichen der Bauform vor, und ohne beides bleibt es offen
  const num = (mpn: string, lib: string) => { const b = build(['P1', 'P2', 'P3'], [['Q1', mpn, { 1: 'P1', 2: 'P2', 3: 'P3' }, { lib }]]); for (const p of b.footprints[0].pads) p.pin = p.num; const x = fetNets(limitCtx(b), b.footprints[0]); return `${[x.g, x.d, x.s].map(n => n ? b.nets[n] : '-').join(' ')} ${x.sure}` }
  ok(num('2N7000', 'Package_TO_SOT_THT:TO-92_Inline') === 'P2 P3 P1 true' && num('BS170', 'Package_TO_SOT_THT:TO-92_Inline') === 'P2 P1 P3 true', `TO-92 aus der Datenbank: 2N7000 S G D, BS170 D G S – ${num('2N7000', 'Package_TO_SOT_THT:TO-92_Inline')}`)
  ok(num('AO3400', SOT) === 'P1 P3 P2 true' && /false$/.test(num('XYZ123', SOT)), 'SOT-23: mit Datenbank sicher, unbekannter Typ nicht')
  const dio = (v: string, mpn: string, i?: number) => build([v, 'VB', 'GND'], [['D1', mpn, { 1: 'VB', 2: v }, { lib: 'Diode_SMD:D_SMA' }]], i ? { [v]: i, VB: i } : {})
  const s = diodeLimits(limitCtx(dio('+12V', 'SS210')), dio('+12V', 'SS210').footprints[0]); ok(s?.vr === 100 && s?.i === 2, 'SS210 = 2 A, 100 V')
  is(dio('+12V', 'SS14'), 'derate-vrrm', 'ok', 'SS14 (40 V) an 12 V')
  is(dio('+48V', 'SS14'), 'derate-vrrm', 'error', 'SS14 (40 V) an 48 V')
  is(dio('+12V', 'SS14', 0.5), 'derate-current', 'ok', '0,5 A durch SS14 (1 A)')
  is(dio('+12V', 'SS14', 2), 'derate-current', 'error', '2 A durch SS14 (1 A)')
  const free = (i: number) => build(['+24V', 'OUT', 'GND', 'G'], [['Q1', 'AO3400', { 1: 'G', 2: 'GND', 3: 'OUT' }, { lib: SOT }], ['D1', 'SS54', { 1: '+24V', 2: 'OUT' }, { lib: 'Diode_SMD:D_SMA' }]], { '+24V': i, OUT: i })
  is(free(6), 'derate-current', 'unknown', 'Freilaufdiode 5 A bei 6 A Laststrom: hängt vom Tastgrad ab', 'D1'); is(free(3), 'derate-current', 'ok', 'Freilaufdiode 5 A bei 3 A', 'D1')
  const tvs = (v: string, t: string) => build([v, 'GND'], [['D1', t, { 1: v, 2: 'GND' }, { lib: 'Diode_SMD:D_SMB' }]])
  is(tvs('+12V', 'SMBJ15A'), 'derate-tvs', 'ok', 'SMBJ15A an 12 V')
  is(tvs('+24V', 'SMBJ15A'), 'derate-tvs', 'error', 'SMBJ15A an 24 V leitet dauernd')
  is(tvs('+12V', 'SMBJ12A'), 'derate-tvs', 'ok', 'SMBJ12A an 12 V: genau VRWM')
}

console.log('Regler, Speicherdrossel, Spulen')
{
  // LM2596-5.0 an 24 V: ΔI = 5·(1 − 5/24)/(33 µH · 150 kHz) = 0,800 A; Spitze bei 2 A = 2,400 A
  const buck = (l: string, props: Record<string, string>, i?: number) => build(['+24V', '+5V', 'SW', 'GND'], [['U1', 'LM2596-5.0', { 1: '+24V', 2: 'SW', 3: 'GND', 4: '+5V', 5: 'GND' }, { pins: { 1: 'VIN', 2: 'OUT', 3: 'GND', 4: 'FB', 5: 'ON/OFF' } }], ['L1', l, { 1: 'SW', 2: '+5V' }, { props }], ['D1', 'SS34', { 1: 'SW', 2: 'GND' }], ['C1', '100u 50V', { 1: '+24V', 2: 'GND' }, { lib: E, props: { 'Ripple Current': '1A' } }], ['C2', '220u 10V', { 1: '+5V', 2: 'GND' }, { lib: E }]], i ? { '+5V': i } : {})
  const a = is(buck('33u', { 'Saturation Current': '4A' }, 2), 'derate-isat', 'ok', '33 µH mit 4 A Sättigung bei 2 A Last')
  ok(near(a?.value, 2 + 0.7996 / 2, 0.01), `Spitzenstrom ${a?.value?.toFixed(3)} A, von Hand 2,400 A`)
  is(buck('33u', { 'Saturation Current': '2.2A' }, 2), 'derate-isat', 'error', 'Sättigung 2,2 A bei 2,4 A Spitze')
  is(buck('33u', {}, 2), 'derate-isat', 'unknown', 'ohne Sättigungsstrom')
  const w = is(buck('33u', {}, 2), 'derate-ripple', 'ok', 'Welligkeit im Eingangselko'); ok(near(w?.value, 2 * Math.sqrt(5 / 24 * 19 / 24), 0.01), 'I(eff) = 2 A · √(D·(1−D)) = 0,812 A')
  is(buck('33u', {}, 2.8), 'derate-regulator', 'warn', '2,8 A am LM2596 (3 A)')
  is(buck('33u', {}, 1), 'derate-regulator', 'ok', '1 A am LM2596')
  is(buck('33u', {}), 'derate-regulator', 'unknown', 'ohne eingetragenen Strom')
  const fb = (i: number) => build(['+5V', 'VCC', 'GND'], [['FB1', '600R 1A', { 1: '+5V', 2: 'VCC' }]], { '+5V': i, VCC: i })
  is(fb(0.5), 'derate-current', 'ok', '0,5 A durch Ferrit mit 1 A'); is(fb(1.5), 'derate-current', 'error', '1,5 A durch Ferrit mit 1 A')
}

console.log('Zusammenfassung: nicht geprüft ist nie in Ordnung')
{
  const b = build(['+12V', 'GND', 'X'], [['C1', '1u 25V', { 1: '+12V', 2: 'GND' }, { lib: C }], ['C2', '1u', { 1: '+12V', 2: 'GND' }, { lib: C }], ['C3', '1u 10V', { 1: '+12V', 2: 'GND' }, { lib: C }], ['C4', '1u 10V', { 1: '+12V', 2: 'GND' }, { lib: C }]])
  const r = designReview(b), bad = r.filter(f => f.rule === 'derate-keramik')
  ok(bad.length === 1 && bad[0].severity === 'error' && bad[0].refs!.join() === 'C3,C4', 'gleiche Verstöße zu einem Befund zusammengefasst')
  const open = r.find(f => f.rule === 'derating-offen'), good = r.find(f => f.rule === 'derating-ok')
  ok(open?.severity === 'info' && /C2/.test(open.detail) && /Nennspannung fehlt/.test(open.detail) && !/C2/.test(good?.detail.split('Restkapazität')[0] ?? ''), 'C2 ohne Nennspannung steht unter „nicht geprüft", nicht unter „in Ordnung"')
  ok(good?.severity === 'ok' && /C1/.test(good.detail), 'C1 steht unter „in Ordnung"')
  ok(r.every(f => f.source.length > 10), 'jeder Befund nennt eine Quelle')
  const strict = deratingChecks(b, { profile: { mlcc: 0.4 } }).find(x => x.ref === 'C1'); ok(strict?.state === 'warn' && DERATING.mlcc === 0.8, 'Profil ändert den geforderten Anteil, nicht die Vorgabe')
  // Dieselbe Überschreitung meldet auch parts/partChecks.ts: Listen mit beiden Prüfungen können sie weglassen
  const pc = partChecks(b, new Map(b.footprints.map(f => [f.ref, classify(f)])), {}, {}).filter(f => /Spannungsfestigkeit/.test(f.title))
  ok(pc.length === 2 && pc.every(f => coveredByReview(r, f)) && !coveredByReview(r, { ...pc[0], refs: ['C1'] }) && !coveredByReview(r, { title: 'U1: Eingangsspannung überschritten', refs: ['C3'] }), 'doppelte Meldungen aus partChecks werden erkannt, andere bleiben')
  b.footprints[2].dnp = true; ok(!deratingChecks(b).some(x => x.ref === 'C3'), 'nicht bestückte Bauteile zählen nicht')
}
ok(near(avrVmin(16), 3.78) && avrVmin(20) === 4.5 && avrVmin(4) === 1.8 && near(avrVmin(10), 2.7), 'ATmega328P: 16 MHz erst ab 3,78 V (Datenblatt, lineare Grenze 2,7 V/10 MHz bis 4,5 V/20 MHz)')

console.log(failed ? `${failed} FEHLER` : 'alles in Ordnung')
process.exit(failed ? 1 : 0)
