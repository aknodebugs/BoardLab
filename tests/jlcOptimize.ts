// JLC-Optimierer: gleichwertige Basic-/Preferred-Teile für Extended-Positionen, Nummernvorschläge ohne LCSC-Nummer, günstigere
// Teile ohne Klassenwechsel (alles mit denselben Kriterien), Ersparnis, Tausch.
//   npx tsx tests/jlcOptimize.ts [Bibliotheksordner] [eigene Platine, z. B. projekt.zip]
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { importBoard } from '../src/core/importBoard'
import { bomLines, lcscOf, manufacturerOf, mpnOf } from '../src/core/export/jlc'
import { bomPriceSource, importClasses, priceBom, sortimentPrices, type PriceSource } from '../src/core/export/bomPrice'
import { plainWatts } from '../src/core/export/passiveValues'
import { applySwaps, baseMpn, CHEAPER_MIN, equalSwaps, optimizeJlc, pkgKey, sizeOf, tantalCase } from '../src/core/export/jlcOptimize'
import { JLC_PRICES } from '../src/core/export/price'
import { parseJlcSearch, type OnlinePart } from '../src/core/library/online'
import type { Board } from '../src/core/model'

let fails = 0
const ok = (c: boolean, m: string) => { console.log((c ? '  ok   ' : ' FEHLER ') + m); if (!c) fails++ }
const FEE = JLC_PRICES.extendedFee

// ---------- Aufbau: Platine mit Extended-Teilen ----------
const two = (ref: string, x: number, value: string, lib: string, props: Record<string, string>, nets: [number, string][] = [[1, '+5V'], [2, 'GND']]) =>
  `(footprint "${lib}" (layer "F.Cu") (at ${x} 10) (property "Reference" "${ref}") (property "Value" "${value}") ${Object.entries(props).map(([k, v]) => `(property "${k}" "${v}")`).join(' ')} (attr smd)
  (pad "1" smd rect (at -0.8 0) (size 0.8 0.9) (layers "F.Cu" "F.Paste" "F.Mask") (net ${nets[0][0]} "${nets[0][1]}"))
  (pad "2" smd rect (at 0.8 0) (size 0.8 0.9) (layers "F.Cu" "F.Paste" "F.Mask") (net ${nets[1][0]} "${nets[1][1]}")))`
const parts = [
  two('R1', 10, '10k', 'Resistor_SMD:R_0603_1608Metric', { LCSC: 'C900001', MPN: 'RX0603-10K', Manufacturer: 'Irgendwer', 'JLCPCB Part Class': 'Extended Part', Datasheet: 'https://alt.example/r.pdf' }),
  two('R2', 12, '10k', 'Resistor_SMD:R_0603_1608Metric', { LCSC: 'C900001', MPN: 'RX0603-10K', Manufacturer: 'Irgendwer', 'JLCPCB Part Class': 'Extended Part', Datasheet: 'https://alt.example/r.pdf' }),
  two('C1', 20, '100n', 'Capacitor_SMD:C_0603_1608Metric', { LCSC: 'C900002', MPN: 'CX0603-104', 'JLCPCB Part Class': 'Extended Part' }),
  two('C2', 30, '1u', 'Capacitor_SMD:C_0603_1608Metric', { LCSC: 'C900003', 'JLCPCB Part Class': 'Extended Part' }),
  two('C3', 40, '4u7', 'Capacitor_SMD:C_0805_2012Metric', { LCSC: 'C900004', 'JLCPCB Part Class': 'Extended Part' }),
  two('U1', 50, 'LM358', 'Package_SO:SOIC-8_3.9x4.9mm_P1.27mm', { LCSC: 'C900005', MPN: 'LM358DR2G', Manufacturer: 'onsemi', 'JLCPCB Part Class': 'Extended Part' }),
  two('D1', 60, 'SS14', 'Diode_SMD:D_SMA', { LCSC: 'C900006', MPN: 'SS14', Manufacturer: 'MDD', 'JLCPCB Part Class': 'Extended Part' }),
  two('Q1', 70, 'AO3400A', 'Package_TO_SOT_SMD:SOT-23', { LCSC: 'C900007', MPN: 'AO3400A', Manufacturer: 'AOS', 'JLCPCB Part Class': 'Extended Part' })
]
const pcb = `(kicad_pcb (version 20221018) (generator test) (general (thickness 1.6)) (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (44 "Edge.Cuts" user))
  (net 0 "") (net 1 "+5V") (net 2 "GND")
  ${parts.join('\n  ')}
  (gr_rect (start 0 0) (end 80 20) (stroke (width 0.1) (type default)) (fill none) (layer "Edge.Cuts")))`
const board: Board = importBoard('o.kicad_pcb', new TextEncoder().encode(pcb))

// Daten der bisherigen Teile (wie JLCPCB online sie liefert)
const P = (code: string, o: Partial<Omit<OnlinePart, 'prices'>> & { prices?: [number, number][] }): OnlinePart => ({
  source: 'lcsc', code, mpn: o.mpn ?? 'M' + code, manufacturer: o.manufacturer ?? 'X', descr: o.descr ?? '', pkg: o.pkg ?? '', category: o.category ?? '',
  stock: o.stock ?? 100000, price: o.prices?.[0]?.[1] ?? 0, currency: '$', prices: (o.prices ?? [[1, 0.01]]).map(([qty, price]) => ({ qty, price })),
  jlc: o.jlc ?? 'basic', datasheet: o.datasheet ?? `https://neu.example/${code}.pdf`, image: '', url: '', params: []
})
const RES = 'Chip Resistor - Surface Mount', MLCC = 'Multilayer Ceramic Capacitors MLCC - SMD/SMT'
const info = new Map<string, OnlinePart>([
  ['C900001', P('C900001', { jlc: 'extended', category: RES, pkg: '0603', descr: '10kΩ 100mW 75V Thick Film Resistor ±1% ±100ppm/℃ 0603 Chip Resistor - Surface Mount ROHS', prices: [[1, 0.02], [100, 0.01]] })],
  ['C900002', P('C900002', { jlc: 'extended', category: MLCC, pkg: '0603', descr: '100nF 50V X7R ±10% 0603 Multilayer Ceramic Capacitors MLCC - SMD/SMT ROHS', prices: [[1, 0.05]] })],
  ['C900003', P('C900003', { jlc: 'extended', category: MLCC, pkg: '0603', descr: '1uF 25V X7R ±10% 0603 Multilayer Ceramic Capacitors MLCC - SMD/SMT ROHS', prices: [[1, 0.03]] })],
  ['C900004', P('C900004', { jlc: 'extended', category: MLCC, pkg: '0805', descr: '4.7uF 16V X5R ±10% 0805 Multilayer Ceramic Capacitors MLCC - SMD/SMT ROHS', prices: [[1, 0.04]] })],
  ['C900005', P('C900005', { jlc: 'extended', category: 'Operational Amplifier', pkg: 'SOIC-8', mpn: 'LM358DR2G', manufacturer: 'onsemi', descr: 'Op amp', prices: [[1, 0.2]] })],
  ['C900006', P('C900006', { jlc: 'extended', category: 'Schottky Diodes', pkg: 'SMA(DO-214AC)', mpn: 'SS14', manufacturer: 'MDD(Microdiode Electronics)', descr: '40V 1A SMA', prices: [[1, 0.03]] })],
  ['C900007', P('C900007', { jlc: 'extended', category: 'MOSFETs', pkg: 'SOT-23-3L', mpn: 'AO3400A', manufacturer: 'Alpha & Omega Semicon', descr: '30V 5.7A', prices: [[1, 0.06]] })]
])
// Sortiment (Basic/Preferred)
const stock: OnlinePart[] = [
  // R 10k 0603: gleichwertig (1 %, 100 mW) und verworfen (5 %, andere Baugröße)
  P('C25804', { category: RES, pkg: '0603', mpn: '0603WAF1002T5E', manufacturer: 'UNI-ROYAL', descr: '-55℃~+155℃ 100mW 10kΩ 75V Thick Film Resistor ±1% ±100ppm/℃ 0603 Chip Resistor - Surface Mount ROHS', prices: [[1, 0.0012]] }),
  P('C100001', { category: RES, pkg: '0603', descr: '100mW 10kΩ 75V Thick Film Resistor ±5% 0603 Chip Resistor - Surface Mount ROHS', prices: [[1, 0.0005]] }),
  P('C25744', { category: RES, pkg: '0402', descr: '62.5mW 10kΩ 50V Thick Film Resistor ±1% 0402 Chip Resistor - Surface Mount ROHS' }),
  // C 100n 0603: gleichwertig (50 V X7R), verworfen: 16 V, Y5V
  P('C14663', { category: MLCC, pkg: '0603', mpn: 'CC0603KRX7R9BB104', manufacturer: 'YAGEO', descr: '100nF 50V X7R ±10% 0603 Multilayer Ceramic Capacitors MLCC - SMD/SMT ROHS', prices: [[1, 0.0021]] }),
  P('C100002', { category: MLCC, pkg: '0603', descr: '100nF 16V X7R ±10% 0603 Multilayer Ceramic Capacitors MLCC - SMD/SMT ROHS', prices: [[1, 0.001]] }),
  P('C100003', { category: MLCC, pkg: '0603', descr: '100nF 50V Y5V +80%-20% 0603 Multilayer Ceramic Capacitors MLCC - SMD/SMT ROHS', prices: [[1, 0.001]] }),
  // C 1u 0603: nur X5R (schlechter als X7R) → verworfen; 1u 0805 X7R → andere Baugröße
  P('C100004', { category: MLCC, pkg: '0603', descr: '1uF 25V X5R ±10% 0603 Multilayer Ceramic Capacitors MLCC - SMD/SMT ROHS' }),
  P('C100005', { category: MLCC, pkg: '0805', descr: '1uF 50V X7R ±10% 0805 Multilayer Ceramic Capacitors MLCC - SMD/SMT ROHS' }),
  // C 4u7 0805 X5R 16 V: Ersatz X7R 25 V ist besser → gleichwertig, aber Toleranz fehlt → prüfen
  P('C100006', { category: MLCC, pkg: '0805', jlc: 'preferred', descr: '4.7uF 25V X7R 0805 Multilayer Ceramic Capacitors MLCC - SMD/SMT ROHS', prices: [[1, 0.01]] }),
  // IC: anderer Typ mit ähnlichem Namen (LM358 von anderem Hersteller, andere Endung) → kein Ersatz
  P('C7950', { category: 'Operational Amplifier', pkg: 'SOIC-8', mpn: 'LM358DR', manufacturer: 'Texas Instruments', descr: 'Op amp' }),
  // Diode: gleiche Teilenummer, anderer Hersteller → prüfen
  P('C2480', { category: 'Schottky Diodes', pkg: 'SMA(DO-214AC)', mpn: 'SS14', manufacturer: 'CJ(Jiangsu Changjing Electronics)', descr: '40V 1A SMA', prices: [[1, 0.0192]] }),
  P('C100007', { category: 'Schottky Diodes', pkg: 'SOD-123FL', mpn: 'SS14', manufacturer: 'Other', descr: '40V 1A' }),
  // MOSFET: dieselbe Teilenummer und derselbe Hersteller, SOT-23 = SOT-23-3L → gleichwertig
  P('C20917', { category: 'MOSFETs', pkg: 'SOT-23', mpn: 'AO3400A', manufacturer: 'Alpha & Omega Semicon', descr: '30V 5.7A', prices: [[1, 0.04]] }),
  // ein Extended-Teil im Sortiment zählt nie als Ersatz
  P('C100008', { category: RES, pkg: '0603', jlc: 'extended', descr: '100mW 10kΩ ±0.1% 0603 Chip Resistor - Surface Mount' })
]
const lines = bomLines(board)
const lookup = (code: string): PriceSource | undefined => { const i = info.get(code); return i ? { prices: i.prices, jlc: 'extended', stock: i.stock, from: 'jlc' } : undefined }
const price = priceBom(lines, 5, lookup)
const opt = optimizeJlc({ board, price, stock, info: c => info.get(c) })
const lineOf = (code: string) => opt.lines.find(l => l.line.lcsc === code)!
const cand = (code: string, part: string) => lineOf(code).candidates.find(c => c.part.code === part)
const rej = (code: string, part: string) => lineOf(code).rejected.find(r => r.code === part)?.why ?? ''

console.log('Hilfsfunktionen')
ok(sizeOf('R_0603_1608Metric') === '0603' && sizeOf('C0805') === '0805' && sizeOf('1008') === '1008' && sizeOf('SOT-23') === '', 'Baugröße aus Footprint und Gehäuse')
ok(tantalCase('CASE-D-7343-28(mm)')?.code === '7343' && tantalCase('CASE-D-7343-28(mm)')?.h === 28 && tantalCase('CASE-B_3528')?.code === '3528' && tantalCase('CASE-A')?.code === '3216', 'Tantal-Gehäuse')
ok(pkgKey('SOT-23-3L') === pkgKey('SOT-23') && pkgKey('SOT-23-5') !== pkgKey('SOT-23') && pkgKey('VQFN-20-EP(3.6x4.6)') === 'VQFN20EP', 'Gehäuseschlüssel')
ok(baseMpn('SI2301CDS-T1-GE3') === 'SI2301CDS' && baseMpn('BAV99,215') === 'BAV99', 'Grundtyp ohne Verpackungsendung')

console.log('Widerstand und Kondensator')
const r = lineOf('C900001')
ok(r.kind === 'R' && r.candidates[0]?.part.code === 'C25804' && r.candidates[0].status === 'gleichwertig', 'R 10k 0603: gleichwertiger Basic-Ersatz gefunden')
ok(/Toleranz/.test(rej('C900001', 'C100001')), 'R mit schlechterer Toleranz (5 % statt 1 %) verworfen')
ok(/Baugröße/.test(rej('C900001', 'C25744')), 'R in anderer Baugröße (0402) verworfen')
ok(!cand('C900001', 'C100008') && !rej('C900001', 'C100008'), 'Extended-Teil im Sortiment ist kein Ersatz')
ok(cand('C900002', 'C14663')?.status === 'gleichwertig', 'C 100n 0603 50 V X7R: gleichwertig')
ok(/Nennspannung 16 V statt 50 V/.test(rej('C900002', 'C100002')), 'geringere Spannung (16 V statt 50 V) verworfen')
ok(/Y5V/.test(rej('C900002', 'C100003')), 'Y5V verworfen')
ok(/Dielektrikum X5R schlechter als X7R/.test(rej('C900003', 'C100004')), 'schlechteres Dielektrikum (X5R statt X7R) verworfen')
ok(/Baugröße/.test(rej('C900003', 'C100005')) && !lineOf('C900003').candidates.length, 'anderes Gehäuse (0805 statt 0603) verworfen – kein Vorschlag')
const c3 = cand('C900004', 'C100006')
ok(c3?.status === 'prüfen' && c3.jlc === 'preferred' && c3.checks.some(k => k.what === 'Toleranz' && k.ok === null) && c3.checks.some(k => k.what === 'Dielektrikum' && k.ok === true) && c3.checks.some(k => k.what === 'Spannung' && k.ok === true), 'besseres Dielektrikum und höhere Spannung, aber Toleranz unbekannt → prüfen')

console.log('Halbleiter und ICs')
ok(lineOf('C900005').candidates.length === 0, 'IC ohne gleiche Teilenummer (LM358DR2G ↔ LM358DR) bekommt keinen Vorschlag')
const d = lineOf('C900006')
ok(d.candidates.length === 1 && d.candidates[0].part.code === 'C2480' && d.candidates[0].status === 'prüfen' && d.candidates[0].checks.some(k => k.what === 'Hersteller' && k.ok === null), 'Diode: gleiche Teilenummer, anderer Hersteller → nur prüfen')
ok(/Gehäuse/.test(rej('C900006', 'C100007')), 'Diode mit gleicher Teilenummer, aber anderem Gehäuse verworfen')
ok(cand('C900007', 'C20917')?.status === 'gleichwertig', 'MOSFET: gleiche Teilenummer, gleicher Hersteller, SOT-23 = SOT-23-3L → gleichwertig')

console.log('Ersparnis')
// R1+R2: 2 je Platine × 5 = 10 St.; bisher 0,02 $ (Staffel ab 1, 10 < 100), neu 0,0012 $ → (0,02 − 0,0012) × 10 = 0,188 $ + 3 $
const rc = r.candidates[0]
ok(r.line.order === 10 && rc.unitDiff === 0.0188 && rc.partsDelta === 0.188 && rc.feeSaved === FEE && rc.saving === 3.188, `R: Preisunterschied 0,0188 $/St., Ersparnis 3,188 $ (${rc.saving})`)
const cc = cand('C900002', 'C14663')!
ok(cc.unitDiff === 0.0479 && cc.partsDelta === 0.2395 && cc.saving === 3.2395, `C: 5 St. × (0,05 − 0,0021) + 3 $ = 3,2395 $ (${cc.saving})`)
const qc = cand('C900007', 'C20917')!
ok(qc.saving === 3.1, `MOSFET: 5 × 0,02 + 3 = 3,1 $ (${qc.saving})`)
ok(opt.withEqual === 3 && opt.withCheck === 2, `3 Positionen gleichwertig, 2 nur prüfen (${opt.withEqual}/${opt.withCheck})`)
ok(Math.abs(opt.saving - (3.188 + 3.2395 + 3.1)) < 1e-9 && opt.feeSaved === 3 * FEE, `Gesamtersparnis nur aus gleichwertigen Tauschen: ${opt.saving} $`)
// Dieselbe Nummer auf zwei Positionen: Rüstgebühr entfällt erst, wenn beide getauscht sind
{
  const l2 = lines.map(l => l.lcsc === 'C900002' ? { ...l } : l)
  const extra = { value: '100nF', refs: ['C9'], footprint: 'C_0603_1608Metric', lcsc: 'C900002' }
  const p2 = priceBom([...l2, extra], 5, lookup)
  const o2 = optimizeJlc({ board, price: p2, stock, info: c => info.get(c) })
  const ls = o2.lines.filter(l => l.line.lcsc === 'C900002')
  ok(ls.length === 2 && ls.every(l => l.candidates[0]?.feeSaved === 0), 'Nummer auf zwei Positionen: je Zeile keine Rüstgebühr eingerechnet')
  ok(Math.abs(o2.saving - opt.saving - ls[1].candidates[0].partsDelta!) < 1e-9, 'Gesamt: Gebühr der Nummer einmal, wenn alle Positionen gleichwertig ersetzt werden')
}

console.log('Sammeltausch: Lager und Ersparnis über alle Positionen')
{
  // zwei Extended-Nummern (je 5 St.), derselbe Ersatz: einzeln reicht das Lager, zusammen nicht
  const run = (st: number, basic: [number, number][], old = 0.02, more: OnlinePart[] = []) => {
    const mk = (code: string) => P(code, { jlc: 'extended', category: RES, pkg: '0603', descr: '10kΩ 100mW ±1% 0603', prices: [[1, old]] }), src = new Map([['C1001', mk('C1001')], ['C1002', mk('C1002')]])
    const l = [{ value: '10k', refs: ['R1'], footprint: 'R_0603_1608Metric', lcsc: 'C1001' }, { value: '10k', refs: ['R2'], footprint: 'R_0603_1608Metric', lcsc: 'C1002' }]
    const pr = priceBom(l, 5, c => src.has(c) ? { prices: src.get(c)!.prices, jlc: 'extended', stock: 1e5, from: 'jlc' } : undefined)
    return optimizeJlc({ board, price: pr, stock: [P('C2001', { category: RES, pkg: '0603', descr: '10kΩ 100mW ±1% 0603', stock: st, prices: basic }), ...more], info: c => src.get(c) })
  }
  const few = run(8, [[1, 0.01]]), eq = equalSwaps(few)
  ok(few.lines.every(l => l.candidates[0]?.status === 'gleichwertig') && eq.length === 1 && /Lager/.test(few.lines[1].pickNote ?? ''), `8 St. für 2 × 5: nur ein Tausch (${eq.length}, „${few.lines[1].pickNote}")`)
  ok(Math.abs(few.saving - (FEE + 5 * 0.01)) < 1e-9 && equalSwaps(run(10, [[1, 0.01]])).length === 2, `Ersparnis zählt nur, was getauscht wird (${few.saving} $); 10 St. reichen für beide`)
  // teurer Basic-Ersatz: 5 × (0,02 − 1,02) = −5 $ gegen 3 $ Rüstgebühr
  const dear = run(1000, [[1, 1.02]])
  ok(dear.lines[0].candidates[0]?.saving === -2 && !equalSwaps(dear).length && dear.saving === 0 && dear.feeSaved === 0 && /nichts/.test(dear.lines[0].pickNote ?? ''), `Netto −2 $: Vorschlag bleibt sichtbar, wird aber nicht mitgetauscht (${dear.saving} $)`)
  ok(equalSwaps(run(1000, [[1, 0.52]])).length === 2, 'Netto +0,50 $ (2,50 $ teurer, 3 $ Gebühr gespart): getauscht')
  // gibt es daneben ein billigeres Preferred-Teil, wird das genommen
  const other = run(1000, [[1, 1.02]], 0.02, [P('C2002', { jlc: 'preferred', category: RES, pkg: '0603', descr: '10kΩ 100mW ±1% 0603', prices: [[1, 0.02]] })])
  ok(equalSwaps(other).every(s => s.candidate.part.code === 'C2002') && Math.abs(other.saving - 2 * FEE) < 1e-9, `statt des teuren Basic-Teils das günstige Preferred-Teil (${other.saving} $)`)
}
{
  // Unbekannter Preis ist nicht 0: weder beim Ersatz noch beim bisherigen Teil
  const mk = (oldPrice: [number, number][], subs: [string, [number, number][]][]) => {
    const o = P('C1001', { jlc: 'extended', category: RES, pkg: '0603', descr: '10kΩ 100mW ±1% 0603', prices: oldPrice })
    const pr = priceBom([{ value: '10k', refs: ['R1'], footprint: 'R_0603_1608Metric', lcsc: 'C1001' }], 5, () => ({ prices: o.prices, jlc: 'extended', stock: 1e5, from: 'jlc' }))
    return optimizeJlc({ board, price: pr, stock: subs.map(([c, prices]) => P(c, { category: RES, pkg: '0603', descr: '10kΩ 100mW ±1% 0603', prices })), info: () => o })
  }
  const noNew = mk([[1, 0.02]], [['C2001', []]]), noOld = mk([], [['C2001', [[1, 0.01]]]])
  ok([noNew, noOld].every(r => r.lines[0].candidates[0]?.status === 'gleichwertig' && r.lines[0].candidates[0].partsDelta === undefined && !equalSwaps(r).length && r.saving === 0 && r.feeSaved === 0), 'Preis einer Seite unbekannt: Vorschlag bleibt sichtbar, wird nicht mitgetauscht, keine Ersparnis behauptet')
  ok(/Preis unbekannt \(Ersatzteil\)/.test(noNew.lines[0].pickNote ?? '') && /Preis unbekannt \(bisheriges Teil\)/.test(noOld.lines[0].pickNote ?? ''), `Grund genannt: „${noNew.lines[0].pickNote}"`)
  const both = mk([[1, 0.02]], [['C2001', []], ['C2002', [[1, 0.1]]]])
  ok(both.lines[0].candidates[0]?.part.code === 'C2002' && equalSwaps(both)[0]?.candidate.part.code === 'C2002' && Math.abs(both.saving - (FEE - 5 * 0.08)) < 1e-9, `Teil mit bekanntem Preis geht vor, auch wenn es etwas teurer ist (${both.saving} $)`)
}
console.log('Nennleistung als Bruch')
{
  const one = (alt: string, neu: string, v = '10k') => { const o = P('C1001', { jlc: 'extended', category: RES, pkg: '0603', descr: alt, prices: [[1, 0.02]] }); const pr = priceBom([{ value: v, refs: ['R1'], footprint: 'R_0603_1608Metric', lcsc: 'C1001' }], 5, () => ({ prices: o.prices, jlc: 'extended', stock: 1e5, from: 'jlc' })); return optimizeJlc({ board, price: pr, stock: [P('C2001', { category: RES, pkg: '0603', descr: neu })], info: () => o }).lines[0] }
  ok(plainWatts('1/4W 1/10 W 0603 1/16W') === '0.25W 0.1 W 0603 0.0625W' && plainWatts('±100ppm/℃ 1 1/2W') === '±100ppm/℃ 1 1/2W', 'Bruch wird gelesen, „1 1/2W" bleibt offen')
  ok(one('10kΩ ±1% 1/10W', '10kΩ 100mW ±1%').candidates[0]?.status === 'gleichwertig', '1/10 W bisher, 100 mW neu: gleichwertig')
  ok(/Leistung|Belastbarkeit/.test(one('10kΩ ±1% 1/4W', '10kΩ 100mW ±1%').rejected[0]?.why ?? ''), '1/4 W bisher, 100 mW neu: verworfen')
}

console.log('Tausch')
const swaps = equalSwaps(opt)
ok(swaps.length === 3 && swaps.every(s => s.candidate.status === 'gleichwertig'), '„Alle gleichwertigen" nimmt nur gleichwertige')
const all = applySwaps(board, [...swaps, { refs: d.line.refs, candidate: d.candidates[0] }])
ok(all.applied === 3 && all.skipped === 1, '„prüfen" wird ohne ausdrückliche Wahl nicht getauscht')
const f1 = all.board.footprints.find(f => f.ref === 'R1')!, f2 = all.board.footprints.find(f => f.ref === 'R2')!
ok(lcscOf(f1.props) === 'C25804' && mpnOf(f1.props) === '0603WAF1002T5E' && manufacturerOf(f1.props) === 'UNI-ROYAL' && f1.props['JLCPCB Part Class'] === 'Basic Part' && lcscOf(f2.props) === 'C25804', 'Tausch setzt LCSC, MPN, Hersteller und Klasse an allen Bauteilen der Position')
ok(f1.props.Datasheet === 'https://neu.example/C25804.pdf', 'Datenblatt des alten Teils wird ersetzt')
ok(all.board.footprints.find(f => f.ref === 'D1')!.props.LCSC === 'C900006', 'Diode („prüfen") unverändert')
ok(board.footprints.find(f => f.ref === 'R1')!.props.LCSC === 'C900001', 'Eingang bleibt unverändert (neuer Stand für Rückgängig)')
const forced = applySwaps(board, [{ refs: d.line.refs, candidate: d.candidates[0] }], true)
ok(lcscOf(forced.board.footprints.find(f => f.ref === 'D1')!.props) === 'C2480' && forced.board.footprints.find(f => f.ref === 'D1')!.props['JLCPCB Part Class'] === 'Basic Part', '„Tauschen" je Zeile (bewusst) tauscht auch „prüfen"')
{
  const after = optimizeJlc({ board: all.board, price: priceBom(bomLines(all.board), 5, c => lookup(c) ?? (stock.find(s => s.code === c) ? { prices: stock.find(s => s.code === c)!.prices, jlc: 'basic' } : undefined)), stock, info: c => info.get(c) })
  ok(after.lines.length === 4 && !after.lines.some(l => ['C900001', 'C900002', 'C900007'].includes(l.line.lcsc)), 'nach dem Tausch keine Extended-Position mehr für die getauschten Teile')
}

console.log('Ohne Nummer und günstiger (eine Quelle für alle Teilevorschläge)')
{
  // zweite Platine: SMD ohne Nummer, Basic-Teile mit teurerem gleichwertigem Doppelgänger, Klassenwechsel, Kleinkram
  const b2parts = [
    two('R10', 10, '10k', 'Resistor_SMD:R_0603_1608Metric', {}),
    two('R11', 12, '33k', 'Resistor_SMD:R_0603_1608Metric', {}),
    two('C10', 14, '10uF/16V', 'Capacitor_SMD:C_0603_1608Metric', {}),
    two('U10', 16, 'LM358', 'Package_SO:SOIC-8_3.9x4.9mm_P1.27mm', {}),
    ...['R20', 'R21', 'R22', 'R23'].map((r, i) => two(r, 20 + i * 2, '10k', 'Resistor_SMD:R_0603_1608Metric', { LCSC: 'C200001' })),
    ...['R24', 'R25'].map((r, i) => two(r, 30 + i * 2, '10k', 'Resistor_SMD:R_0603_1608Metric', { LCSC: 'C300001' })),
    ...['C20', 'C21'].map((r, i) => two(r, 40 + i * 2, '100n', 'Capacitor_SMD:C_0603_1608Metric', { LCSC: 'C200002' })),
    two('R30', 50, '10k', 'Resistor_SMD:R_0603_1608Metric', { LCSC: 'C25804' })
  ]
  const board2: Board = importBoard('o2.kicad_pcb', new TextEncoder().encode(pcb.replace(/\(footprint[\s\S]*\n  \(gr_rect/, b2parts.join('\n  ') + '\n  (gr_rect')))
  const stock2 = [...stock,
    P('C200001', { category: RES, pkg: '0603', descr: '100mW 10kΩ 75V Thick Film Resistor ±1% ±100ppm/℃ 0603 Chip Resistor - Surface Mount ROHS', prices: [[1, 0.05]] }),
    P('C300001', { category: RES, pkg: '0603', descr: '100mW 10kΩ 75V Thick Film Resistor ±1% ±100ppm/℃ 0603 Chip Resistor - Surface Mount ROHS', prices: [[1, 0.0013]] }),
    P('C200002', { category: MLCC, pkg: '0603', descr: '100nF 50V X7R ±10% 0603 Multilayer Ceramic Capacitors MLCC - SMD/SMT ROHS', prices: [[1, 0.05]] }),
    P('C200003', { category: MLCC, pkg: '0603', jlc: 'preferred', descr: '100nF 50V X7R ±10% 0603 Multilayer Ceramic Capacitors MLCC - SMD/SMT ROHS', prices: [[1, 0.001]] }),
    P('C400001', { category: MLCC, pkg: '0603', descr: '10uF 10V X5R ±20% 0603 Multilayer Ceramic Capacitors MLCC - SMD/SMT ROHS' }),
    P('C400002', { category: MLCC, pkg: '0603', jlc: 'preferred', descr: '10uF 25V X5R ±20% 0603 Multilayer Ceramic Capacitors MLCC - SMD/SMT ROHS', prices: [[1, 0.01]] })
  ]
  const bySrc = new Map(stock2.map(x => [x.code, x]))
  const look2 = (code: string): PriceSource | undefined => { const x = bySrc.get(code); return x ? { prices: x.prices, jlc: x.jlc, stock: x.stock, from: 'sortiment' } : undefined }
  const lines2 = bomLines(board2)
  const price2 = priceBom(lines2, 5, look2)
  const o2 = optimizeJlc({ board: board2, price: price2, stock: stock2, info: () => undefined })
  const ln = (ref: string) => o2.lines.find(l => l.line.refs.includes(ref))
  const r10 = ln('R10')!, c10 = ln('C10')!
  ok(r10?.reason === 'none' && r10.candidates[0]?.part.code !== 'C100001' && r10.candidates.every(c => c.status === 'prüfen' && c.saving === 0 && c.feeSaved === 0), 'ohne Nummer: R 10k 0603 bekommt Nummernvorschlag, nie „gleichwertig", ohne Ersparnis; 5 % nicht vor 1 %')
  ok(r10.candidates[0].checks.some(k => k.what === 'Toleranz' && k.ok === null) && ln('R11')?.reason === 'none' && ln('R11')!.candidates.length === 0 && !!ln('R11')!.note, 'Toleranz bisher unbekannt → prüfen; 33k nicht im Sortiment: Position ohne Vorschlag mit Hinweis')
  ok(c10?.reason === 'none' && c10.candidates[0]?.part.code === 'C400002' && /Nennspannung 10 V statt 16 V/.test(c10.rejected.find(r => r.code === 'C400001')?.why ?? ''), 'ohne Nummer: Spannung aus dem Wert (10µF/16V) wird eingehalten, 10 V verworfen')
  ok(!ln('U10') && o2.withNumber === 2, 'IC ohne Nummer wird nicht geraten; 2 Positionen mit Nummernvorschlag')
  const cheap = ln('R20')
  ok(cheap?.reason === 'cheaper' && cheap.candidates[0]?.part.code === 'C25804' && cheap.candidates[0].status === 'gleichwertig' && cheap.candidates[0].feeSaved === 0 && cheap.candidates[0].partsDelta === 0.976, `günstiger ohne Klassenwechsel: Basic-Doppelgänger 0,05 $ → 0,0012 $, 20 St. = 0,976 $ (${cheap?.candidates[0]?.partsDelta})`)
  // C25804 ist für R30 schon verplant (5 St.): 22 St. am Lager reichen für die 20 St. von R20 allein, nicht für beide zusammen
  const withStock = (n: number) => optimizeJlc({ board: board2, price: price2, stock: stock2.map(x => x.code === 'C25804' ? { ...x, stock: n } : x), info: () => undefined }).lines.find(l => l.line.refs.includes('R20'))?.candidates.find(c => c.part.code === 'C25804')
  ok(cheap?.line.order === 20 && withStock(25)?.status === 'gleichwertig' && withStock(22)?.status !== 'gleichwertig', 'Lager des Ersatzteils zählt die Menge mit, die eine andere Position schon braucht')
  ok(!ln('R24') && !ln('R30'), `Unterschied unter der Schwelle (${CHEAPER_MIN.usd} $) und schon das günstigste Teil: kein Vorschlag`)
  const cap = ln('C20')
  ok(cap?.reason === 'cheaper' && cap.candidates[0]?.part.code === 'C14663' && !cap.candidates.some(c => c.jlc === 'preferred'), 'Basic wird nie durch Preferred ersetzt, auch wenn das billiger wäre')
  ok(o2.lines.every(l => l.reason !== 'cheaper' || l.candidates.every(c => c.status === 'gleichwertig')), '„günstiger" nur mit belegt gleichwertigen Teilen')
  ok(o2.withEqual === 2 && o2.feeSaved === 0 && Math.abs(o2.saving - (0.976 + 0.479)) < 1e-9, `Ersparnis ohne Rüstgebühr: 0,976 + 0,479 = ${o2.saving} $`)
  const eq2 = equalSwaps(o2)
  ok(eq2.length === 2 && eq2.every(s => !r10.line.refs.some(r => s.refs.includes(r))), '„Alle gleichwertigen" nimmt die günstigeren, nicht die Nummernvorschläge')
  const done = applySwaps(board2, [...eq2, { refs: r10.line.refs, candidate: r10.candidates[0] }], true)
  const lc = (b: Board, ref: string) => lcscOf(b.footprints.find(f => f.ref === ref)!.props)
  ok(done.applied === 3 && lc(done.board, 'R20') === 'C25804' && lc(done.board, 'R23') === 'C25804' && lc(done.board, 'R10') === r10.candidates[0].part.code && lc(done.board, 'R11') === '', 'Tausch setzt Nummern für Position und Nummernvorschlag; Eingang bleibt')
  ok(lc(board2, 'R20') === 'C200001' && lc(board2, 'R10') === '', 'Eingang unverändert')
  // Rest des Eingangs: keine Extended-Positionen → keine Rüstgebühr
  ok(price2.extended === 0 && o2.lines.every(l => l.reason !== 'extended'), 'ohne Extended-Teile keine Gebührenzeilen')
}

// ---------- Nutzerprojekt mit dem Sortiment der Bibliothek ----------
console.log('Nutzerprojekt')
const lib = process.argv[2] ?? process.env.BOARDLAB_LIB ?? '../BoardLab-Bibliothek'
const sortFile = join(lib, 'online', 'jlc-sortiment.json')
// Eigene Platine (EasyEDA-Pro-Zip o. Ä.): dritter Aufrufparameter oder BOARDLAB_OPT_PROJECT
const zip = process.argv[3] ?? process.env.BOARDLAB_OPT_PROJECT ?? ''
if (!existsSync(sortFile) || !zip || !existsSync(zip)) console.log('  Sortiment der Bibliothek oder eigene Platine fehlt – übersprungen')
else {
  const s = sortimentPrices(JSON.parse(readFileSync(sortFile, 'utf8')))
  const b = importBoard('x.zip', new Uint8Array(readFileSync(zip)))
  const ls = bomLines(b)
  const cached = (c: string) => { const f = join(lib, 'online', 'jlc-parts', c + '.json'); return existsSync(f) ? parseJlcSearch({ data: { componentPageInfo: { list: [JSON.parse(readFileSync(f, 'utf8'))] } } }).hits[0] : undefined }
  const jlc = new Map<string, PriceSource>()
  for (const l of ls) { const h = l.lcsc ? cached(l.lcsc) : undefined; if (h) jlc.set(l.lcsc, { prices: h.prices, ...(h.jlc ? { jlc: h.jlc } : {}), stock: h.stock, from: 'jlc' }) }
  const p = priceBom(ls, 5, c => bomPriceSource(c, { sortiment: s, jlc, partClass: importClasses(ls) }))
  const o = optimizeJlc({ board: b, price: p, stock: s.parts ?? [], info: cached })
  console.log(`  ${zip.split(/[\\/]/).pop()}: ${p.lines.length} Positionen, ${o.lines.filter(l => l.reason === 'extended').length} Extended, ${o.withNumber} Nummernvorschläge, gleichwertig ${o.withEqual}, nur prüfen ${o.withCheck}, Ersparnis (gleichwertige, 5 Platinen) ${o.saving} $`)
  for (const l of o.lines) for (const c of l.candidates) console.log(`    ${l.reason} ${l.line.refs.join(',')} ${l.line.lcsc} → ${c.part.code} ${c.part.mpn} (${c.part.manufacturer}) ${c.status}, Ersparnis ${c.saving} $`)
  ok(o.lines.filter(l => l.reason === 'extended').length === p.extended && o.lines.every(l => l.candidates.every(c => c.part.jlc !== 'extended')), 'jede Extended-Position untersucht, nur Basic/Preferred vorgeschlagen')
  ok(!o.lines.some(l => l.kind === 'teil' && l.candidates.some(c => c.status === 'gleichwertig' && c.checks.some(k => k.ok !== true))), 'kein „gleichwertig" mit offenem Kriterium')
}

console.log(fails ? `\n${fails} FEHLER` : '\nalle Prüfungen bestanden')
process.exit(fails ? 1 : 0)
