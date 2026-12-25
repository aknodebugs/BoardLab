// Preisschätzung prüfen (Platine, Bestückung) und Werte lesen:  npx tsx tests/price.ts
// Die Teilevorschläge (Extended, ohne Nummer, günstiger) prüft tests/jlcOptimize.ts.
import { importBoard } from '../src/core/importBoard'
import { assemblyPrice, boardPrice, JLC_PRICES, priceEstimate } from '../src/core/export/price'
import { parseFarads, parseOhms } from '../src/core/export/passiveValues'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const near = (a: number | undefined, b: number) => a !== undefined && Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b))

console.log('Werte lesen')
ok(near(parseOhms('10k'), 1e4) && near(parseOhms('4k7'), 4700) && near(parseOhms('4,7 kΩ'), 4700) && near(parseOhms('100R'), 100) && near(parseOhms('2R2'), 2.2) && near(parseOhms('0R'), 0) && near(parseOhms('1M'), 1e6) && near(parseOhms('120'), 120) && near(parseOhms('10K 1%'), 1e4), 'Widerstände: 10k, 4k7, 4,7 kΩ, 100R, 2R2, 0R, 1M, 120, 10K 1%')
ok(parseOhms('NTC') === undefined && parseOhms('10uF') === undefined && parseOhms('BSS138') === undefined, 'kein Widerstandswert: NTC, 10uF, BSS138')
ok(near(parseFarads('100n')?.value, 1e-7) && near(parseFarads('0.1uF')?.value, 1e-7) && near(parseFarads('4u7')?.value, 4.7e-6) && near(parseFarads('22pF')?.value, 22e-12) && near(parseFarads('10µF/16V')?.value, 1e-5) && parseFarads('10µF/16V')?.volts === 16 && parseFarads('100n 50V')?.volts === 50, 'Kondensatoren: 100n, 0.1uF, 4u7, 22pF, 10µF/16V, 100n 50V')
ok(parseFarads('10k') === undefined && parseFarads('LED') === undefined, 'kein Kondensatorwert: 10k, LED')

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

const hdi = boardPrice({ ...four, vias: [{ at: { x: 10, y: 10 }, d: 0.3, drill: 0.1, net: 0, span: ['F.Cu', 'In1.Cu'] }] }, 5)
ok(!hdi.promo && /HDI-Auftrag/.test(hdi.note) && !/HDI/.test(boardPrice(four, 5).note), 'Sacklöcher: Hinweis, dass der Aufpreis nicht enthalten ist')

console.log('Bestückungslohn')
const a5 = assemblyPrice(small, 5)!, a50 = assemblyPrice(small, 50)!
ok(a5.kind === 'economic' && a5.joints === 4 && a5.parts === 2 && near(a5.usd, +(JLC_PRICES.setupEconomic + JLC_PRICES.stencil + 4 * 5 * JLC_PRICES.joint).toFixed(2)), `eine Seite: Economic, ${a5.joints} Lötstellen, ${a5.usd} $`)
ok(a50.jointFee > a5.jointFee && assemblyPrice(small, 5, 2)!.usd - a5.usd === 2 * JLC_PRICES.extendedFee, 'Lötstellen wachsen mit der Stückzahl, Extended-Pauschale kommt dazu')
const both = pcb(80, 60, fp('R1', 10, '10k', 'R_0603') + fp('R2', 30, '10k', 'R_0603', '', 'B.Cu'))
ok(assemblyPrice(both, 5)!.kind === 'standard' && assemblyPrice(both, 5)!.setup === JLC_PRICES.setupStandardBoth, 'beidseitig: Standard PCBA')
ok(assemblyPrice(big, 5) === undefined && !priceEstimate(big, 5).assembly, 'ohne Bauteile kein Bestückungslohn')

console.log(failed ? `\n${failed} FEHLER` : '\nPreis: alles in Ordnung')
process.exit(failed ? 1 : 0)
