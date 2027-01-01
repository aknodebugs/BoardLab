// Ein Datenblattwert darf einen strengeren vorhandenen Wert nur lockern, wenn Größe, Bedingung und Art dieselben sind. Fälle einzeln, dann erzeugt:
// zufällige Blattwerte mit unpassender Art oder Bedingung dürfen nie ein Ergebnis verbessern.   npx tsx tests/datenblattStreng.ts
import { forgetSheets, learnSheets, type SheetFacts } from '../src/core/datasheet/facts'
import { withSheet } from '../src/core/datasheet/feed'
import { QUANTITIES, type DsValue, type Quantity } from '../src/core/datasheet/values'
import { setNetVoltageTool } from '../src/core/design/netVolts'
import type { Board } from '../src/core/model'
import { classify } from '../src/core/packages'
import { findSeed } from '../src/core/parts/db'
import { resolvePart } from '../src/core/parts/resolve'
import { deratingChecks } from '../src/core/review/derating'
import { designReview } from '../src/core/review/review'
import { stressTest } from '../src/core/quality/stress'
import { autoPowers, unproven } from '../src/core/thermal/autoPower'
import { lossOf, setLoss } from '../src/core/thermal/partPower'
import { schaltung, type P } from './fixtures/schaltung'

let failed = 0, stamp = 0
const ok = (c: unknown, m: string) => { console.log((c ? '  ok  ' : '  FEHLER  ') + m); if (!c) failed++ }
type Row = { q: Quantity; min?: number; typ?: number; max?: number; at?: Record<string, number>; cond?: string; name?: string; quote?: string; sec?: DsValue['sec'] }
const LIMITS = /^(vds|vgs_max|id|vrrm|if_av|vceo|ic|pd|tj_max|vin_abs)$/, REC = /^(vin|iout|tj_op)$/
const val = (r: Row): DsValue => ({ unit: QUANTITIES[r.q]?.unit ?? '', page: 4, conf: 'hoch', sec: LIMITS.test(r.q) ? 'abs' : REC.test(r.q) ? 'rec' : 'elec', name: r.name ?? (r.q === 'vin' ? 'Supply voltage' : r.q), quote: r.quote ?? (r.q === 'vin' ? 'VDD Supply voltage' : r.q), ...r } as DsValue)
const blatt = (mpn: string, l: Row[], x: Partial<SheetFacts> = {}): SheetFacts => ({ key: mpn.toUpperCase().replace(/[^A-Z0-9]/g, ''), mpn, sha: 'a'.repeat(64), source: 'hersteller', at: `t${stamp++}`, match: { level: 'genau', found: mpn, page: 1 }, values: l.map(val), ...x })
const only = (...l: SheetFacts[]) => { forgetSheets(); learnSheets(l) }
const SOT = 'Package_TO_SOT_SMD:SOT-23', TO = 'Package_TO_SOT_THT:TO-220-3_Vertical', SO8 = 'Package_SO:SOIC-8', R6 = 'Resistor_SMD:R_0603_1608Metric', K = (p: string, r = 'J1'): P => [r, 'Klemme', 'TerminalBlock', p]
const make = (parts: P[], volts: Record<string, number>, amps: Record<string, number> = {}) => Object.entries(volts).reduce((b, [net, v]) => setNetVoltageTool(b, { net, volts: v }).board, schaltung(parts, amps) as Board)
const power = (b: Board, ref: string) => autoPowers({ board: b, pkgs: new Map(b.footprints.map(f => [f.ref, classify(f)])), loss: lossOf(b) }).find(x => x.ref === ref)!
const check = (b: Board, rule: string, ref: string) => deratingChecks(b).find(x => x.rule === rule && x.ref === ref)
const part = (b: Board, ref: string) => { const f = b.footprints.find(f => f.ref === ref)!; return resolvePart(f, classify(f), {}) }

const fet = (val: string, gate: number | undefined, amps: number, lib = SOT) => { const g = gate === undefined ? 'EXT' : `+${gate}V`; return make([K(`1:+24V 2:GND 3:${g}`), K('1:LAST 2:+24V', 'J2'), ['Q1', val, lib, lib === SOT ? '1/G:G 2/S:GND 3/D:LAST' : '1/G:G 2/D:LAST 3/S:GND'],
  ...(gate === undefined ? [['R1', '100', R6, '1:EXT 2:G'] as P] : [['U9', 'STM32F103C8T6', 'Package_QFP:LQFP-48', `1/VDD:${g} 2/VSS:GND 3/PA0:X`] as P, ['R1', '100', R6, '1:X 2:G'] as P]), ['R2', '100k', R6, '1:G 2:GND']], { '+24V': 24, ...(gate === undefined ? {} : { [g]: gate }) }, { LAST: amps }) }
const ldo = (val: string, amps: number, vin = 5) => make([K('1:+VIN 2:GND'), K('1:+3V3 2:GND', 'J2'), ['U1', val, 'Package_TO_SOT_SMD:SOT-23-5', '1/VIN:+VIN 2/GND:GND 3/EN:+VIN 5/VOUT:+3V3']], { '+VIN': vin, '+3V3': 3.3 }, { '+3V3': amps })
const dio = (val: string, amps: number) => make([K('1:+12V 2:GND'), K('1:VO 2:GND', 'J2'), ['D1', val, 'Diode_SMD:D_SMA', '1/K:VO 2/A:+12V']], { '+12V': 12 }, { '+12V': amps, VO: amps })
const chip = (val: string, v: number) => make([K(`1:+VS 2:GND`), ['U1', val, SO8, '1/VDD:+VS 2/GND:GND 3/SDA:SDA']], { '+VS': v })

console.log('Grenztemperatur')
{
  const abs: Row = { q: 'tj_max', min: -40, max: 150, name: 'Operating junction temperature range, TJ' }, b = ldo('ZXL33-3.3', 0.1), s = ldo('AMS1117-3.3', 0.1)
  only(blatt('ZXL33-3.3', [abs])); ok(part(b, 'U1').tMax === 125, `nur absoluter Grenzwert, keine eingebauten Daten: ${part(b, 'U1').tMax} °C bleibt`)
  only(blatt('AMS1117-3.3', [abs])); ok(part(s, 'U1').tMax === 125, 'nur absoluter Grenzwert: hebt die eingebaute Grenze nicht')
  only(blatt('AMS1117-3.3', [abs, { q: 'tj_op', min: -40, max: 105 }])); ok(part(s, 'U1').tMax === 105, 'Betriebsgrenze geht vor')
  only(blatt('ZXL33-3.3', [{ ...abs, max: 110 }])); ok(part(b, 'U1').tMax === 110, 'ein kleinerer absoluter Grenzwert senkt die Grenze')
  only(blatt('ZXN4711', [{ q: 'vds', max: 30 }, { q: 'tj_max', min: -55, max: 150, name: 'Operating and Storage Junction Temperature Range' }])); ok(part(fet('ZXN4711', 5, 1), 'Q1').tMax === 150, 'einzelner Transistor mit Betriebsangabe: 150 °C')
  only(blatt('ZXN4711', [{ q: 'vds', max: 30 }, { q: 'tj_max', max: 175, name: 'Junction temperature' }])); ok(part(fet('ZXN4711', 5, 1), 'Q1').tMax === 125, 'ohne das Wort Betrieb: bleibt bei 125 °C')
}
{
  // Betriebsgrenze gleich dem Grenzwert, oder der Grenzwert fehlt: kein Beleg, die bisherige Grenze anzuheben
  const s = ldo('LM2576S-3.3', 0.1, 12), z = ldo('ZXL33-3.3', 0.1), op = (max: number): Row => ({ q: 'tj_op', min: -40, max }), ab = (max: number): Row => ({ q: 'tj_max', min: -40, max, name: 'Junction temperature' })
  for (const [b, m] of [[s, 'LM2576S-3.3'], [z, 'ZXL33-3.3']] as const) {
    only(blatt(m, [op(150)])); ok(part(b, 'U1').tMax === 125, `${m}: Betriebsgrenze 150 °C ohne Grenzwert daneben hebt nichts an (${part(b, 'U1').tMax} °C)`)
    only(blatt(m, [op(150), ab(150)])); ok(part(b, 'U1').tMax === 125, `${m}: Betriebsgrenze gleich dem Grenzwert hebt nichts an`)
    only(blatt(m, [op(140), ab(150)])); ok(part(b, 'U1').tMax === 140, `${m}: eigener, höherer Grenzwert daneben belegt 140 °C`)
    only(blatt(m, [op(140), ab(150)], { match: { level: 'familie', found: 'LM2576', page: 1, rest: 'S' } })); ok(part(b, 'U1').tMax === 125, `${m}: Typ nicht genau genannt: hebt nichts an`)
    only(blatt(m, [op(140), ab(150)], { match: { level: 'genau', found: m, page: 1, pkg: { name: 'SOT-23-5', named: false } } })); ok(part(b, 'U1').tMax === 125, `${m}: Bauform nicht im Blatt: hebt nichts an`)
  }
  const air = ldo('ZXL33-3.3', 0.1); only(blatt('ZXL33-3.3', [op(70), ab(150)])); ok(part(air, 'U1').tMax === 125 && designReview(air).some(x => x.rule === 'sheet-clash' && x.severity === 'info' && /Umgebung/.test(x.title) && /70 °C/.test(x.detail)), 'Betriebsbereich bis 70 °C bei 150 °C Grenzwert: vermutlich die Umgebung, Hinweis statt Grenze')
  only(blatt('ZXL33-3.3', [op(105), ab(150)])); ok(part(air, 'U1').tMax === 105, '105 °C bleibt eine Betriebsgrenze')
  const p = chip('ZXS900', 5.8); only(blatt('ZXS900', [{ q: 'vin', min: 2.5, max: 5.5 }, { q: 'vin_abs', max: 6.5 }])); ok(check(p, 'derate-supply', 'U1')?.state === 'error', 'Versorgung über der Betriebsgrenze, unter dem Grenzwert: Fehler')
}
console.log('Dauerstrom je Gate-Spannung')
{
  const I = [{ q: 'vds', max: 30 }, { q: 'vgs_th', min: 0.6, max: 1.5 }, { q: 'rds_on', max: 0.03, at: { vgs: 10 } }, { q: 'rds_on', max: 0.06, at: { vgs: 3 } }, { q: 'id', max: 4.8, at: { vgs: 4.5, ta: 25 } }, { q: 'id', max: 2, at: { vgs: 3, ta: 25 } }] as Row[]; only(blatt('ZXN4711', I))
  const lim = (g: number | undefined) => check(fet('ZXN4711', g, 2.5), 'derate-current', 'Q1'); ok(lim(12)?.limit === 4.8 && lim(12)?.state !== 'error', `12 V am Gate: 4,8 A (${lim(12)?.state})`); ok(lim(3.3)?.limit === 2 && lim(3.3)?.state === 'error', '3,3 V am Gate: 2 A, 2,5 A sind zu viel'); ok(lim(undefined)?.limit === 2, 'Gate-Spannung nicht bekannt: die strengste Zeile')
}
console.log('Durchlasswiderstand und Gate-Spannung')
{
  const F = [{ q: 'vds', max: 75 }, { q: 'vgs_th', min: 2, max: 4 }, { q: 'rds_on', max: 0.011, at: { vgs: 10 } }] as Row[]; only(blatt('ZXN75', F))
  const five = fet('ZXN75', 5, 1, TO), a = power(five, 'Q1'); ok(unproven(a) && /^mindestens/.test(a.note), `5 V am Gate, Blatt nur bei 10 V: nicht belegt (${a.note.slice(0, 70)})`)
  ok(!stressTest(five).probes.some(p => p.state === 'hält' && /Temperatur/.test(p.title) && p.refs.includes('Q1')), 'keine Entwarnung für die Temperatur')
  ok(designReview(five).some(x => x.rule === 'gate-drive' && /nur 5 V am Gate, nötig sind 10 V/.test(x.title)), 'die Warnung zur Gate-Spannung kommt auch für Teile aus dem Datenblatt')
  ok(unproven(power(fet('ZXN75', undefined, 1, TO), 'Q1')), 'Gate-Spannung nicht bekannt: nicht belegt'); ok(!unproven(power(fet('ZXN75', 12, 1, TO), 'Q1')), '12 V am Gate: Zeile bei 10 V gilt')
  const f = five.footprints.find(x => x.ref === 'Q1')!; ok(withSheet(f, undefined)?.channel === 'N', 'positive Schwelle und Messspannung: N-Kanal')
  only(blatt('ZXN75', F.map(x => ({ ...x, quote: 'P-Channel Enhancement Mode' })))); ok(withSheet(f, undefined)?.channel === undefined, 'der Text nennt P-Kanal: Kanal bleibt offen')
  only(blatt('ZXN75', [{ q: 'vds', max: -20 }, { q: 'vgs_th', max: -0.9 }, { q: 'rds_on', max: 0.05, at: { vgs: -4.5 } }])); ok(withSheet(f, undefined)?.channel === 'P', 'negative Werte: P-Kanal')
  // Zwei Quellen: Liegen beide an, ist der P-Kanal-Typ aus. Das sagt nichts über die Gate-Spannung im eingeschalteten Zustand
  const two = make([K('1:SOLAR 2:GND'), K('1:VBUS 2:GND', 'J2'), K('1:VIN 2:GND', 'J3'), ['Q1', 'AO3401A', SOT, '1/G:SOLAR 2/S:VIN 3/D:VBUS'], ['R1', '4.7k', R6, '1:SOLAR 2:GND']], { SOLAR: 5, VBUS: 5, VIN: 5 }, { VBUS: 0.33, VIN: 0.33 }); only(blatt('AO3401A', [{ q: 'vds', max: 30 }, { q: 'rds_on', max: 0.05, at: { vgs: -10 } }, { q: 'rds_on', max: 0.085, at: { vgs: -2.5 } }]))
  // Dass er voll durchschaltet, belegt die Schaltung: Gate an der zweiten Quelle, Widerstand nach Masse. Ohne den Widerstand ist es nicht belegt
  const full = setLoss(two, ['Q1'], { duty: 1 }); ok(!unproven(power(full, 'Q1')) && /85 mΩ/.test(power(full, 'Q1').note), `Umschaltung zweier Quellen: die ungünstigste Zeile statt „keine Gate-Spannung“ (${power(full, 'Q1').note.slice(0, 70)})`); ok(!unproven(power(two, 'Q1')) && /85 mΩ/.test(power(two, 'Q1').note), 'ohne Angabe am Bauteil dasselbe'); const bare = { ...two, footprints: two.footprints.filter(x => x.ref !== 'R1') }; ok(unproven(power(bare, 'Q1')), 'ohne den Widerstand nach Masse bleibt es offen')
  // Eingebaut 26,5 mΩ bei 10 V: Das Blatt nennt nur 4,5 V, der eingebaute Wert bleibt als eigene Zeile
  const seed = findSeed('AO3400A')!; only(blatt('AO3400A', [{ q: 'rds_on', max: 0.002, at: { vgs: 12 } }])); const d = withSheet(fet('AO3400A', 5, 1).footprints.find(x => x.ref === 'Q1')!, seed)!; ok(d.rdsOn! >= seed.rdsOn!, `eine günstigere Zeile für mehr Gate-Spannung verdrängt den eingebauten Wert nicht (${d.rdsOn} mΩ)`)
}
console.log('Kurzzeit, Kupferfläche, Betriebsbereiche')
{
  const s = findSeed('DMG2305UX')!, H = make([K('1:+5V 2:GND'), K('1:LAST 2:GND', 'J2'), ['Q1', 'DMG2305UX-7', SOT, '1/G:G 2/S:+5V 3/D:LAST'], ['R1', '100k', R6, '1:+5V 2:G']], { '+5V': 5 }, { '+5V': 4.6, LAST: 4.6 })
  only(blatt('DMG2305UX-7', [{ q: 'id', max: 5, at: { ta: 25 }, quote: 'ID | t<10s ID A … TA = +25°C -5.0' }])); ok(check(H, 'derate-current', 'Q1')?.limit === s.idMax && check(H, 'derate-current', 'Q1')?.state === 'error', `Strom für „t<10s“ gilt nicht dauernd: 4,6 A bei höchstens ${s.idMax} A bleiben ein Fehler`)
  only(blatt('DMG2305UX-7', [{ q: 'id', max: 5, at: { ta: 25 } }])); const near = check(H, 'derate-current', 'Q1'); ok(near?.limit === s.idMax && /das Datenblatt nennt 5 A.*strengere Wert/.test(near!.source), 'ein etwas größerer Strom ohne Nachweis: der kleinere gilt, die Herkunft sagt es'); ok(!designReview(H).some(x => x.rule === 'sheet-clash'), 'geringer Unterschied: kein eigener Befund')
  const D = dio('1N5822', 1), ja = findSeed('1N5822')!.rthJA!; only(blatt('1N5822', [{ q: 'rth_ja', max: 0.7 * ja }])); ok(part(D, 'D1').data!.rthJA === ja, 'günstigerer Wärmewiderstand ohne Nachweis: der eingebaute gilt')
  only(blatt('ZXD55', [{ q: 'rth_ja', max: 28, cond: 'mounted on 2.5 x 2.5 inch copper' }])); ok(part(dio('ZXD55', 1), 'D1').data?.rthJA === undefined, 'Wärmewiderstand mit großer Kupferfläche gilt nicht'); only(blatt('ZXD55', [{ q: 'rth_ja', max: 90, cond: 'minimum pad, 2 oz copper' }])); ok(part(dio('ZXD55', 1), 'D1').data?.rthJA === 90, 'mit der kleinsten Lötfläche gilt er')
  only(blatt('ZXS900', [{ q: 'vin', min: 3, max: 3.6 }, { q: 'vin', min: 4.5, max: 5.5 }])); ok(!check(chip('ZXS900', 3.3), 'derate-supply', 'U1') && !check(chip('ZXS900', 5), 'derate-supply', 'U1'), 'zwei getrennte Versorgungsbereiche: offen, keine falsche Warnung')
  const inv = (out: number) => make([K('1:+5V 2:GND 3:NEG'), ['U1', 'ZXINV60', SO8, '1/GND:GND 2/VIN:+5V 3/OUT:NEG 4/CFLY-:A 5/CFLY+:B']], { '+5V': 5, NEG: out }); only(blatt('ZXINV60', [{ q: 'vin', min: 1.6, max: 5.5 }]))
  ok(check(inv(-5), 'derate-supply', 'U1')?.state === 'ok', 'Ladungspumpe mit negativem Ausgang: kein Fehlalarm'); const op = make([K('1:+12V 2:GND 3:-12V'), ['U1', 'ZXINV60', SO8, '8/V+:+12V 4/V-:-12V 1/OUT:X']], { '+12V': 12, '-12V': -12 }); only(blatt('ZXINV60', [{ q: 'vin', min: 3, max: 20 }])); ok(check(op, 'derate-supply', 'U1')?.state === 'error', 'Verstärker zwischen ±12 V: 24 V zählen weiter')
}
console.log('Bestand und doppelte Zeile')
{
  const b = fet('ZXN4711', 5, 1), F = blatt('ZXN4711', [{ q: 'vds', max: 60 }])
  only({ ...F, values: [null, { q: 'vds' }, { q: 'vds', max: '60' }, 7, ...F.values] as never }); ok(check(b, 'derate-vds', 'Q1')?.limit === 60, 'beschädigte Einträge brechen nichts ab, gute bleiben'); only({ ...F, values: null as never }); ok(check(b, 'derate-vds', 'Q1')?.state === 'unknown', 'ohne Werteliste: offen')
  only({ ...F, reader: 5 }); learnSheets([{ ...F, reader: 6, values: [val({ q: 'vds', max: 20 })] }]); ok(check(b, 'derate-vds', 'Q1')?.limit === 20, 'neu gelesen mit gleichem Datum: der neue Wert gilt')
  forgetSheets(); const n = chip('NE555', 3.3); only(blatt('NE555', [{ q: 'vin', min: 4.5, max: 16 }])); const l = designReview(n).filter(x => x.refs?.includes('U1') && /supply-min|derate-supply/.test(x.rule)); ok(l.length === 1, `zu wenig Versorgung steht einmal da (${l.map(x => x.rule).join()})`)
}

console.log('Erzeugt: unpassende Werte verbessern nichts')
{
  let x = +(process.argv[2] ?? 20261231); const rnd = () => { x = (x * 1103515245 + 12345) & 0x7fffffff; return x / 0x7fffffff }, any = <T>(l: readonly T[]) => l[Math.floor(rnd() * l.length)], u = (a: number, b: number) => +(a * (b / a) ** rnd()).toPrecision(3)
  const SHORT = ['t<10s', 't ≤ 5 s', 'pulsed, 300 µs', 'transient', 'single shot'], WIDE = ['1 inch² copper', '6 cm² copper area', 'on 2.5 x 2.5 in pad', 'with heatsink', '200 LFM airflow']
  /** Werte, die nicht zur Schaltung passen: andere Art, andere Bedingung. gate = Gate-Spannung der Schaltung */
  const bad: Record<string, ((gate: number, amps: number) => Row)[]> = {
    all: [() => ({ q: 'tj_max', max: any([150, 175, 200]), name: 'Junction temperature' }), () => ({ q: 'rth_ja', max: u(5, 60), cond: any([...SHORT, ...WIDE]) }), () => ({ q: 'pd', max: u(5, 200), at: { tc: 25 } }), () => ({ q: 'pd', max: u(2, 20), cond: any(SHORT) })],
    Q: [() => ({ q: 'id', max: u(5, 200), at: { ta: 25 }, ...any([{ cond: any(SHORT) }, { quote: `ID ${any(SHORT)} 9 A` }]) }), g => ({ q: 'rds_on', max: u(0.0005, 0.02), at: { vgs: Math.max(g * 1.5, any([6, 10, 12])) } }), () => ({ q: 'rds_on', typ: u(0.0005, 0.02), at: { vgs: 2.5 } }), () => ({ q: 'rds_on', max: u(0.0005, 0.02) }), () => ({ q: 'vds', typ: u(40, 400) }), () => ({ q: 'vgs_max', typ: 30 }), () => ({ q: 'qg', max: u(1e-9, 1e-8) })],
    U: [() => ({ q: 'tj_max', min: -40, max: 150, name: 'Operating junction temperature, TJ' }), () => ({ q: 'vin_abs', max: u(20, 60) }), () => ({ q: 'iout', typ: u(1, 5) }), () => ({ q: 'iout', max: u(2, 9), cond: any(SHORT) }), () => ({ q: 'vin', typ: u(20, 60) }), () => ({ q: 'vdo', max: 0.01, at: { iout: 0.001 } }), () => ({ q: 'iq', max: 1e-6, at: { iout: 0 } })],
    D: [(_g, a) => ({ q: 'vf', max: u(0.05, 0.2), at: { if: a / 50 } }), () => ({ q: 'vf', typ: 0.1, at: { if: 5 } }), () => ({ q: 'if_av', max: u(10, 100), cond: any(SHORT) }), () => ({ q: 'vrrm', typ: 600 })]
  }
  /** Werte, die passen; mit ihnen darf sich etwas bessern, durch zusätzliche unpassende nicht weiter */
  const good: Record<string, ((amps: number) => Row)[]> = {
    // Der Grenzwert steht immer dabei und liegt darüber: Ein zusätzlicher, unpassender darf daran nichts ändern
    all: [() => ({ q: 'tj_op', min: -40, max: any([105, 125]) }), () => ({ q: 'rth_ja', max: u(80, 400), cond: 'minimum pad' })],
    Q: [() => ({ q: 'vds', max: u(20, 100) }), a => ({ q: 'id', max: +(a * u(0.6, 4)).toPrecision(3), at: { ta: 25 } }), () => ({ q: 'rds_on', max: u(0.02, 0.2), at: { vgs: any([2.5, 4.5]) } }), () => ({ q: 'vgs_th', min: 0.5, max: 1.5 }), () => ({ q: 'vgs_max', max: any([8, 12, 20]) })],
    U: [() => ({ q: 'vin', min: 2.5, max: any([4.5, 5.5, 15, 36]) }), a => ({ q: 'iout', max: +(a * u(0.6, 4)).toPrecision(3) }), a => ({ q: 'iq', max: 0.005, at: { iout: a } })],
    D: [() => ({ q: 'vrrm', max: any([10, 20, 40]) }), a => ({ q: 'if_av', max: +(a * u(0.6, 4)).toPrecision(3) }), a => ({ q: 'vf', max: u(0.3, 1.1), at: { if: a * 5 } })]
  }
  const RANK: Record<string, number> = { ok: 0, unknown: 1, warn: 2, error: 3, 'hält': 0, 'nicht geprüft': 1, 'hält nicht': 3 }
  const look = (b: Board, ref: string, deep: boolean) => {
    const m = new Map<string, number>(), p = part(b, ref), a = power(b, ref)
    for (const c of deratingChecks(b)) if (c.ref === ref) m.set(`${c.rule} ${c.dir ?? ''}`, RANK[c.state])
    m.set('grenze', -p.tMax); if (p.data?.rthJA) m.set('rthja', p.data.rthJA); m.set('leistung belegt', unproven(a) || a.how === 'grob' ? 1 : 0); if (!unproven(a) && a.w !== undefined) m.set('verlust', +a.w.toPrecision(5))
    if (deep) m.set('temperatur', Math.max(0, ...stressTest(b).probes.filter(q => /Temperatur/.test(q.title) && q.refs.includes(ref)).map(q => RANK[q.state])))
    return m
  }
  const better = (before: Map<string, number>, now: Map<string, number>) => [...before].filter(([k, v]) => { const w = now.get(k); return w === undefined ? k.startsWith('derate') && v > 1 : w < v - 1e-9 && !(k === 'verlust' && now.get('leistung belegt') === 1) }).map(([k, v]) => `${k} ${v} → ${now.get(k)}`)
  const miss: string[] = []; let runs = 0, moved = 0; const N = +(process.argv[3] ?? 200)
  for (let i = 0; i < N; i++) {
    const kind = any(['Q', 'U', 'D'] as const), amps = u(0.05, 6), gate = any([3.3, 5, 12, undefined]), mpn = kind === 'Q' ? any(['ZXN4711', 'AO3400A', 'IRLML6344', 'IRF540N']) : kind === 'U' ? any(['ZXL33-3.3', 'AMS1117-3.3', 'AP2112K-3.3']) : any(['ZXD55', 'SS34', '1N5822'])
    const b = kind === 'Q' ? fet(mpn, gate, amps, mpn === 'IRF540N' ? TO : SOT) : kind === 'U' ? ldo(mpn, amps / 10, any([5, 12])) : dio(mpn, amps), ref = kind === 'Q' ? 'Q1' : kind === 'U' ? 'U1' : 'D1', io = kind === 'U' ? amps / 10 : amps
    const some = (l: ((...a: never[]) => Row)[], n: number, ...a: number[]) => Array.from({ length: n }, () => (any(l) as (...a: number[]) => Row)(...a)), U = some([...bad.all, ...bad[kind]] as never, 1 + Math.floor(rnd() * 4), gate ?? 5, io), own = some([...good.all, ...good[kind]] as never, 1 + Math.floor(rnd() * 4), io), deep = i % 8 === 0
    // Woran BoardLab einen MOSFET und seinen Kanal erkennt, steht immer dabei: Erkannt zu werden ist keine Lockerung
    const G: Row[] = kind === 'Q' ? [{ q: 'vds', max: 60 }, { q: 'vgs_th', min: 0.5, max: 1.5 }, { q: 'rds_on', max: 0.3, at: { vgs: 2.5 } }, ...own] : own
    const say = (how: string, l: Row[], w: string[]) => { if (w.length) miss.push(`${mpn}, Gate ${gate ?? '–'}, ${io.toPrecision(2)} A, ${how}: ${w.join('; ')} durch ${JSON.stringify(l)}`) }
    forgetSheets(); const none = look(b, ref, deep); only(blatt(mpn, U)); const withBad = look(b, ref, deep); say('ohne Blatt', U, better(none, withBad))
    only(blatt(mpn, G)); const fine = look(b, ref, deep); only(blatt(mpn, [...U, ...G])); const both = look(b, ref, deep); say(`passende Werte ${JSON.stringify(G)}`, U, better(fine, both))
    runs += 2; if (JSON.stringify([...none]) !== JSON.stringify([...fine])) moved++
  }
  forgetSheets(); for (const t of miss.slice(0, 8)) console.log('      ' + t.slice(0, 420)); ok(!miss.length, `${runs} Vergleiche mit zufälligen unpassenden Werten: ${miss.length} Verbesserungen`); ok(moved > N / 2, `passende Werte wirken (${moved} von ${N})`)
}
console.log(failed ? `${failed} FEHLER` : 'alles in Ordnung'); process.exit(failed ? 1 : 0)
