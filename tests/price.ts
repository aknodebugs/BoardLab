// Preisschätzung und günstigere Alternativen prüfen:  npx tsx tests/price.ts [Sortiment.json] [Platinen ...]
import { readFileSync, existsSync } from 'node:fs'
import { basename } from 'node:path'
import { importBoard } from '../src/core/importBoard'
import { demoKicadPcb } from '../src/core/demo'
import { assemblyPrice, boardPrice, JLC_PRICES, priceEstimate } from '../src/core/export/price'
import { applyAlternatives, chipSize, findAlternatives, parseFarads, parseOhms, passiveOf } from '../src/core/export/alternatives'
import { parseJlcSearch, type OnlinePart } from '../src/core/library/online'
import { bomLines } from '../src/core/export/jlc'
import type { Board } from '../src/core/model'
import { emptySchematic } from '../src/core/schematic/schematic'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const near = (a: number | undefined, b: number) => a !== undefined && Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b))

console.log('Werte lesen')
ok(near(parseOhms('10k'), 1e4) && near(parseOhms('4k7'), 4700) && near(parseOhms('4,7 kΩ'), 4700) && near(parseOhms('100R'), 100) && near(parseOhms('2R2'), 2.2) && near(parseOhms('0R'), 0) && near(parseOhms('1M'), 1e6) && near(parseOhms('120'), 120) && near(parseOhms('10K 1%'), 1e4), 'Widerstände: 10k, 4k7, 4,7 kΩ, 100R, 2R2, 0R, 1M, 120, 10K 1%')
ok(parseOhms('NTC') === undefined && parseOhms('10uF') === undefined && parseOhms('BSS138') === undefined, 'kein Widerstandswert: NTC, 10uF, BSS138')
ok(near(parseFarads('100n')?.value, 1e-7) && near(parseFarads('0.1uF')?.value, 1e-7) && near(parseFarads('4u7')?.value, 4.7e-6) && near(parseFarads('22pF')?.value, 22e-12) && near(parseFarads('10µF/16V')?.value, 1e-5) && parseFarads('10µF/16V')?.volts === 16 && parseFarads('100n 50V')?.volts === 50, 'Kondensatoren: 100n, 0.1uF, 4u7, 22pF, 10µF/16V, 100n 50V')
ok(parseFarads('10k') === undefined && parseFarads('LED') === undefined, 'kein Kondensatorwert: 10k, LED')
ok(chipSize('Resistor_SMD:R_0603_1608Metric') === '0603' && chipSize('C0402') === '0402' && chipSize('C_1206_3216Metric_Pad1.33x1.80mm_HandSolder') === '1206' && chipSize('SOT-23') === '' && chipSize('LQFP-48_7x7mm') === '', 'Bauform aus dem Footprint-Namen')
ok(passiveOf({ ref: 'R3', value: '10k', lib: 'x:R_0603' })?.kind === 'R' && passiveOf({ ref: 'C1', value: '100n', lib: 'x' })?.kind === 'C' && !passiveOf({ ref: 'U1', value: '10k', lib: 'x' }) && !passiveOf({ ref: 'D1', value: '100n', lib: 'x' }), 'nur R und C werden angefasst')

console.log('Platinenpreis')
const fp = (ref: string, x: number, val: string, lib: string, lcsc = '', layer = 'F.Cu') => `(footprint "${lib}" (layer "${layer}") (at ${x} 10) (property "Reference" "${ref}") (property "Value" "${val}")${lcsc ? ` (property "LCSC" "${lcsc}")` : ''} (attr smd)
  (pad "1" smd roundrect (at -0.825 0) (size 0.8 0.95) (layers "${layer}" "${layer[0]}.Paste" "${layer[0]}.Mask") (roundrect_rratio 0.25) (net 1 "A"))
  (pad "2" smd roundrect (at 0.825 0) (size 0.8 0.95) (layers "${layer}" "${layer[0]}.Paste" "${layer[0]}.Mask") (roundrect_rratio 0.25) (net 2 "B")))`
const pcb = (w: number, h: number, parts: string, inner = '') => importBoard('p.kicad_pcb', new TextEncoder().encode(`(kicad_pcb (version 20221018) (generator test) (general (thickness 1.6)) (layers (0 "F.Cu" signal) ${inner} (31 "B.Cu" signal) (44 "Edge.Cuts" user))
  (net 0 "") (net 1 "A") (net 2 "B") ${parts}
  (gr_rect (start 0 0) (end ${w} ${h}) (stroke (width 0.1) (type default)) (fill none) (layer "Edge.Cuts")))`))
const small = pcb(80, 60, fp('R1', 10, '10k', 'Resistor_SMD:R_0603_1608Metric') + fp('C1', 20, '100n', 'Capacitor_SMD:C_0603_1608Metric'))
ok(boardPrice(small, 5).usd === JLC_PRICES.promo2L && boardPrice(small, 5).promo && boardPrice(small, 10).usd === JLC_PRICES.promo2L10, '2 Lagen bis 100 × 100 mm: Kleinformat-Preis für 5 und 10 Stück')
const p50 = boardPrice(small, 50), p100 = boardPrice(small, 100)
ok(!p50.promo && p50.usd > JLC_PRICES.promo2L10 && p100.usd > p50.usd && p100.usd / 100 < p50.usd / 50, `größere Stückzahl: teurer, je Stück billiger (50: ${p50.usd} $, 100: ${p100.usd} $)`)
const big = pcb(160, 120, '')
ok(!boardPrice(big, 5).promo && boardPrice(big, 5).usd > boardPrice(small, 5).usd && Math.abs(boardPrice(big, 5).areaCm2 - 192) < 0.01, `über 100 mm: kein Kleinformat (${boardPrice(big, 5).usd} $, ${boardPrice(big, 5).areaCm2} cm²)`)
const four = pcb(45, 45, '', '(1 "In1.Cu" signal) (2 "In2.Cu" signal)'), four80 = pcb(80, 60, '', '(1 "In1.Cu" signal) (2 "In2.Cu" signal)')
ok(boardPrice(four, 5).layers === 4 && boardPrice(four, 5).promo && boardPrice(four80, 5).usd === JLC_PRICES.small4L && boardPrice(four80, 20).usd > boardPrice(small, 20).usd, '4 Lagen: Aktion bis 50 mm, darüber teurer als 2 Lagen')

console.log('Bestückungslohn')
const a5 = assemblyPrice(small, 5)!, a50 = assemblyPrice(small, 50)!
ok(a5.kind === 'economic' && a5.joints === 4 && a5.parts === 2 && near(a5.usd, +(JLC_PRICES.setupEconomic + JLC_PRICES.stencil + 4 * 5 * JLC_PRICES.joint).toFixed(2)), `eine Seite: Economic, ${a5.joints} Lötstellen, ${a5.usd} $`)
ok(a50.jointFee > a5.jointFee && assemblyPrice(small, 5, 2)!.usd - a5.usd === 2 * JLC_PRICES.extendedFee, 'Lötstellen wachsen mit der Stückzahl, Extended-Pauschale kommt dazu')
const both = pcb(80, 60, fp('R1', 10, '10k', 'R_0603') + fp('R2', 30, '10k', 'R_0603', '', 'B.Cu'))
ok(assemblyPrice(both, 5)!.kind === 'standard' && assemblyPrice(both, 5)!.setup === JLC_PRICES.setupStandardBoth, 'beidseitig: Standard PCBA')
ok(assemblyPrice(big, 5) === undefined && !priceEstimate(big, 5).assembly, 'ohne Bauteile kein Bestückungslohn')

console.log('Günstigere Alternativen')
const part = (code: string, cat: string, pkg: string, descr: string, jlc: OnlinePart['jlc'], stock = 1000, price = 0.002): OnlinePart => ({ source: 'lcsc', code, mpn: code, manufacturer: 'X', descr, pkg, category: cat, stock, price, currency: '$', prices: [{ qty: 1, price }], jlc, datasheet: '', image: '', url: '', params: [] })
const RES = 'Chip Resistor - Surface Mount', CAP = 'Multilayer Ceramic Capacitors MLCC - SMD/SMT'
const stock = [
  part('C25804', RES, '0603', '100mW 10kΩ 75V Thick Film Resistor ±1% 0603', 'basic'),
  part('C99001', RES, '0603', '100mW 10kΩ 75V Thick Film Resistor ±5% 0603', 'basic', 9e6),
  part('C99002', RES, '0402', '10kΩ ±1% 0402', 'basic'),
  part('C99003', RES, '0603', '4.7kΩ ±1% 0603', 'preferred'),
  part('C14663', CAP, '0603', '100nF 50V X7R ±10% 0603', 'basic'),
  part('C99004', CAP, '0603', '100nF 16V X5R ±10% 0603', 'basic', 9e6),
  part('C99005', CAP, '0603', '10uF 10V X5R ±20% 0603', 'preferred'),
  part('C99006', CAP, '0603', '10uF 25V X5R ±20% 0603', 'preferred', 0),
  part('C99007', RES, '0603', '2.2Ω ±1% 0603', 'basic')
]
const bd = pcb(80, 60, [
  fp('R1', 5, '10k', 'Resistor_SMD:R_0603_1608Metric'), fp('R2', 10, '10k', 'Resistor_SMD:R_0603_1608Metric'),
  fp('R3', 15, '4k7', 'Resistor_SMD:R_0603_1608Metric', 'C555555'), fp('R4', 20, '10k', 'Resistor_SMD:R_0603_1608Metric', 'C25804'),
  fp('R5', 25, '33k', 'Resistor_SMD:R_0603_1608Metric'), fp('R6', 30, '2R2', 'Resistor_SMD:R_0603_1608Metric'),
  fp('C1', 35, '100n', 'Capacitor_SMD:C_0603_1608Metric'), fp('C2', 40, '10uF/16V', 'Capacitor_SMD:C_0603_1608Metric'), fp('C3', 45, '10u', 'Capacitor_SMD:C_0603_1608Metric'),
  fp('U1', 50, '10k', 'Package_TO_SOT_SMD:SOT-23'), fp('C4', 55, '100n', 'Capacitor_SMD:C_0805_2012Metric')
].join(' '))
const alts = findAlternatives(bd, stock)
const by = (ref: string) => alts.find(a => a.refs.includes(ref))
ok(by('R1')?.part.code === 'C25804' && by('R1')!.refs.join() === 'R1,R2' && by('R1')!.reason === 'none', 'ohne Nummer: Basic-Teil mit 1 % statt 5 %, Position zusammengefasst')
ok(by('R3')?.part.code === 'C99003' && by('R3')!.reason === 'extended', 'Nummer außerhalb des Sortiments: Preferred-Teil als Ersatz')
ok(!by('R4') && !by('R5') && !by('U1') && !by('C4'), 'schon Basic, Wert nicht im Sortiment, kein R/C, andere Bauform: kein Vorschlag')
ok(by('R6')?.part.code === 'C99007', '2R2 wird als 2,2 Ω erkannt')
ok(by('C1')?.part.code === 'C14663' && /X7R/.test(by('C1')!.note) && /50 V/.test(by('C1')!.note), 'Kondensator: X7R und höhere Spannung zuerst')
ok(!by('C2') && by('C3')?.part.code === 'C99005', 'Spannung im Wert wird eingehalten (10 V reicht nicht für 16 V), ohne Bestand kein Vorschlag')
const withInfo = findAlternatives(bd, stock, { C555555: { stock: 100, jlc: 'extended', price: 0.05, prices: [{ qty: 1, price: 0.05 }] } }, 5)
ok(Math.abs(withInfo.find(a => a.refs[0] === 'R3')!.saves - (0.05 * 5 + 3 - 0.002 * 5)) < 1e-9, 'Ersparnis: Teilepreis plus Rüstpauschale')
ok(!findAlternatives(bd, stock, { C555555: { stock: 100, jlc: 'basic', price: 0.05, prices: [] } }).some(a => a.refs[0] === 'R3'), 'laut Abruf schon Basic: kein Vorschlag')
const applied = applyAlternatives(bd, alts)
ok(bomLines(applied).find(l => l.refs.includes('R1'))!.lcsc === 'C25804' && bomLines(applied).find(l => l.refs.includes('R3'))!.lcsc === 'C99003' && bomLines(applied).find(l => l.refs.includes('R5'))!.lcsc === '' && bd.footprints.find(f => f.ref === 'R1')!.props.LCSC === undefined, 'übernehmen setzt die Nummern, Original bleibt unverändert')
ok(findAlternatives(applied, stock).length === 0 && bomLines(applied).find(l => l.refs.includes('R1'))!.refs.join() === 'R1,R2,R4', 'danach keine Vorschläge mehr, gleiche Teile fallen zusammen')
{
  // mit Schaltplan: die Nummer landet auch am Symbol, damit Schaltplan und Platine gleich bleiben
  const schematic = { ...emptySchematic(), symbols: bd.footprints.map((f, i) => ({ def: 'Device:R', ref: f.ref, value: f.value, footprint: f.lib, at: { x: i * 10, y: 0 }, rot: 0, mirror: false, unit: 1 })) }
  const withSch = applyAlternatives({ ...bd, schematic }, alts)
  const symLcsc = (ref: string) => withSch.schematic!.symbols.find(y => y.ref === ref)!.props?.LCSC
  ok(alts.every(a => a.refs.every(r => symLcsc(r) === a.part.code && withSch.footprints.find(f => f.ref === r)!.props.LCSC === a.part.code)) && symLcsc('R5') === undefined, 'mit Schaltplan: Nummer auch am Symbol jedes Bezeichners')
}

const args = process.argv.slice(2)
const real = args.find(a => /\.json$/i.test(a) && existsSync(a))
if (real) {
  const hits = parseJlcSearch(JSON.parse(readFileSync(real, 'utf8'))).hits
  console.log(`Echtes Sortiment: ${hits.length} Teile`)
  const boards: Board[] = [importBoard('Demo.kicad_pcb', new TextEncoder().encode(demoKicadPcb())), ...args.filter(a => a !== real && existsSync(a)).map(a => importBoard(basename(a), new Uint8Array(readFileSync(a))))]
  for (const b of boards) {
    const al = findAlternatives(b, hits), est = priceEstimate(b, 5)
    console.log(`   ${b.name}: Platine ${est.board.usd} $ (${est.board.note}), Bestückung ${est.assembly ? est.assembly.usd + ' $ (' + est.assembly.kind + ', ' + est.assembly.joints + ' Lötstellen)' : '–'}; ${al.length} Vorschläge`)
    for (const a of al.slice(0, 8)) console.log(`      ${a.refs.slice(0, 4).join(',')} ${a.value} ${a.pkg} [${a.lcsc || 'ohne Nr.'}] → ${a.part.code} ${a.part.jlc} ${a.note} · ${a.part.descr.slice(0, 70)}`)
    ok(al.every(a => chipSize(a.part.pkg) === a.pkg && a.part.stock > 0 && a.part.jlc !== 'extended'), 'Vorschläge: gleiche Bauform, lieferbar, ohne Rüstkosten')
  }
  ok(findAlternatives(pcb(80, 60, fp('R1', 5, '10k', 'R_0603') + fp('C1', 15, '100n', 'C_0402')), hits).length === 2, '10k 0603 und 100n 0402 stehen im echten Sortiment')
}
console.log(failed ? `\n${failed} FEHLER` : '\nPreis und Alternativen: alles in Ordnung')
process.exit(failed ? 1 : 0)
