// Fertiger-Preisvergleich prüfen (Quellenlage, Rechnung, Grenzen, eigene Werte, Projektdatei):  npx tsx tests/fabCompare.ts
import { importBoard } from '../src/core/importBoard'
import { assemblyPrice, boardPrice } from '../src/core/export/price'
import { applyOverrides, boardFabStats, checkLimits, compareFabs, fabCompareMarkdown, FAB_MODELS, fabPrice, defaultOptions, sanitizeFabCompare, unsourcedRows } from '../src/core/export/fabCompare'
import { rulesOf } from '../src/core/rules'
import { loadProject, saveProject } from '../src/core/edit/project'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const near = (a: number, b: number) => Math.abs(a - b) < 0.011

const fp = (ref: string, x: number, lib: string, layer = 'F.Cu') => `(footprint "${lib}" (layer "${layer}") (at ${x} 10) (property "Reference" "${ref}") (property "Value" "10k") (attr smd)
  (pad "1" smd roundrect (at -0.825 0) (size 0.8 0.95) (layers "${layer}" "${layer[0]}.Paste" "${layer[0]}.Mask") (roundrect_rratio 0.25) (net 1 "A"))
  (pad "2" smd roundrect (at 0.825 0) (size 0.8 0.95) (layers "${layer}" "${layer[0]}.Paste" "${layer[0]}.Mask") (roundrect_rratio 0.25) (net 2 "B")))`
const pcb = (w: number, h: number, parts: string, inner = '', extra = '') => importBoard('p.kicad_pcb', new TextEncoder().encode(`(kicad_pcb (version 20221018) (generator test) (general (thickness 1.6)) (layers (0 "F.Cu" signal) ${inner} (31 "B.Cu" signal) (44 "Edge.Cuts" user))
  (net 0 "") (net 1 "A") (net 2 "B") ${parts} ${extra}
  (gr_rect (start 0 0) (end ${w} ${h}) (stroke (width 0.1) (type default)) (fill none) (layer "Edge.Cuts")))`))
const small = pcb(80, 60, fp('R1', 10, 'R_0603') + fp('R2', 20, 'R_0603'))

console.log('Quellenlage')
ok(unsourcedRows().length === 0, 'jede Zeile hat Quelle + Stand oder ist „geschätzt“' + (unsourcedRows().length ? ': ' + unsourcedRows().slice(0, 5).join(', ') : ''))
ok(FAB_MODELS.every(m => m.rows.every(r => r.min <= r.max && r.min >= 0)), 'min ≤ max, nichts negativ')
ok(FAB_MODELS.every(m => m.rows.every(r => !r.quelle || /^\d{4}-\d{2}-\d{2}$/.test(r.stand ?? ''))), 'Stand als Datum JJJJ-MM-TT')
ok(FAB_MODELS.every(m => m.rows.every(r => !(r.geschaetzt && r.quelle))), 'nie zugleich belegt und geschätzt')
const spread = (id: string) => FAB_MODELS.find(m => m.id === id)!.rows.filter(r => r.geschaetzt && r.key.startsWith('pcb.m2')).every(r => r.max > r.min)
ok(spread('pcbway') && spread('europa'), 'geschätzte Preise sind Spannen, keine Punktwerte')
ok(FAB_MODELS.every(m => /Einfuhr|Zoll|Steuer/.test(m.importNote) && /geschätzt/.test(m.importNote)), 'Zoll/Steuer nur als Text mit „geschätzt“')

console.log('JLCPCB gleich dem bisherigen Preis')
const opt = defaultOptions(undefined, 0)
const jlc = FAB_MODELS.find(m => m.id === 'jlcpcb')!, st = boardFabStats(small)
for (const q of [5, 10, 50, 100]) {
  const r = fabPrice(jlc, st, q, opt), b = boardPrice(small, q).usd, a = assemblyPrice(small, q)!.usd
  ok(near(r.pcb.min, b) && near(r.pcb.max, b) && near(r.assembly!.min, a), `${q} Stück: Platine ${r.pcb.min} $ = ${b} $, Bestückung ${r.assembly!.min} $ = ${a} $`)
}
const one = fabPrice(jlc, st, 1, opt)
ok(one.ordered === 5 && near(one.pcb.min, boardPrice(small, 5).usd), '1 Stück: es werden 5 bestellt (Mindestmenge)')
ok(near(fabPrice(jlc, st, 5, { ...opt, extended: 2 }).assembly!.min - fabPrice(jlc, st, 5, opt).assembly!.min, 6), 'Extended-Teile: 3 $ je Teil')
const enig = fabPrice(jlc, st, 50, { ...opt, finish: 'enig' }), hasl = fabPrice(jlc, st, 50, opt)
ok(enig.pcb.max > hasl.pcb.max && enig.pcb.max > enig.pcb.min, 'ENIG teurer und als Spanne (geschätzt)')

console.log('Vergleich')
const c = compareFabs(small)
ok(c.columns.length === 4 && c.columns.every(k => k.results.length === 5) && c.columns[0].results.map(r => r.qty).join() === '1,5,10,50,100', 'vier Fertiger, Stückzahlen 1/5/10/50/100')
ok(c.columns.every(k => k.results.every(r => r.total.min <= r.total.max && near(r.total.min, r.pcb.min + (r.assembly?.min ?? 0) + r.shipping.min))), 'Summe = Platine + Bestückung + Versand (min und max)')
const osh = c.columns.find(k => k.fab.id === 'oshpark')!
ok(osh.results.every(r => !r.assembly) && osh.results[0].ordered === 3, 'OSH Park: keine Bestückung, 3er-Päckchen')
// 80 × 60 mm = 7,44 in² → 5 $/in² für 3 Stück: 3 Stück ≈ 37,2 $
ok(near(osh.results[0].pcb.min, 5 * (80 * 60) / 645.16), `OSH Park 2 Lagen 3 Stück: ${osh.results[0].pcb.min} $ ≈ 5 $ je Quadratzoll`)
ok(c.columns.find(k => k.fab.id === 'europa')!.results[4].total.min > 0 && /Richtwert, ersetzt kein Angebot/.test(c.note), 'Hinweis „Richtwert, ersetzt kein Angebot“')
const md = fabCompareMarkdown(c)
ok(/Richtwert, ersetzt kein Angebot/.test(md) && /JLCPCB/.test(md) && /Zoll\/Steuer \(geschätzt\)/.test(md), 'Markdown enthält Hinweis, Fertiger und Zoll/Steuer')
ok(compareFabs(small, undefined, 0, [7]).columns[0].results.length === 1, 'eigene Stückzahlen')
const more = fabPrice(jlc, st, 5, { ...opt, assembly: false })
ok(!more.assembly, 'ohne Bestückung keine Bestückungszeile')

console.log('Grenzen')
const withClr = (b: ReturnType<typeof pcb>, c: number) => ({ ...b, rules: { ...rulesOf(b), clearance: c } })
const fine = withClr(pcb(60, 40, fp('R1', 10, 'R_0603'), '', '(segment (start 5 5) (end 20 5) (width 0.2) (layer "F.Cu") (net 1)) (via (at 30 5) (size 0.6) (drill 0.3) (layers "F.Cu" "B.Cu") (net 1))'), 0.2)
ok(compareFabs(fine).columns.every(k => k.warnings.length === 0), 'normale Platine (0,2 mm Bahn, 0,3 mm Bohrung): kein Fertiger meldet etwas')
const tight = withClr(pcb(60, 40, fp('R1', 10, 'R_0603'), '', '(segment (start 5 5) (end 20 5) (width 0.1) (layer "F.Cu") (net 1)) (via (at 30 5) (size 0.5) (drill 0.2) (layers "F.Cu" "B.Cu") (net 1))'), 0.1)
const ct = compareFabs(tight)
const w = (id: string) => ct.columns.find(k => k.fab.id === id)!.warnings.join('|')
ok(w('jlcpcb') === '' && w('pcbway') === '', 'JLCPCB und PCBWay: 0,1 mm Bahn und 0,2 mm Bohrung gehen')
ok(/Leiterbahn/.test(w('oshpark')) && /Bohrung/.test(w('oshpark')) && /Regelabstand/.test(w('oshpark')) && !/Ringbreite/.test(w('oshpark')), `OSH Park meldet Bahn, Abstand und Bohrung: ${w('oshpark').slice(0, 120)}…`)
ok(/Leiterbahn/.test(w('europa')) && /Regelabstand/.test(w('europa')) && !/Bohrung|Ringbreite/.test(w('europa')), 'Europa-Klasse: Bahn und Abstand (0,1 < 0,15), Bohrung 0,2 und Ring 0,15 gehen')
const ml = pcb(60, 40, fp('R1', 10, 'R_0603'), '(1 "In1.Cu" signal) (2 "In2.Cu" signal) (3 "In3.Cu" signal) (4 "In4.Cu" signal)')
ok(/Lagen/.test(compareFabs(ml).columns.find(k => k.fab.id === 'oshpark')!.warnings.join()), '6 Lagen: OSH Park meldet Lagenzahl')
const huge = pcb(700, 100, '')
ok(compareFabs(huge).columns.filter(k => /Platine 700/.test(k.warnings.join())).map(k => k.fab.id).join() === 'jlcpcb,europa,oshpark', 'Platine 700 mm: JLCPCB, Europa und OSH Park melden die Größe, PCBWay (bis 1150) nicht')

console.log('Eigene Werte')
const own = { overrides: { jlcpcb: { 'ship.base': { min: 7, max: 7 }, 'asm.joint': { min: 0.01, max: 0.01 } } } }
const o1 = applyOverrides(jlc, own.overrides)
ok(o1.rows.find(r => r.key === 'ship.base')!.own === true && !o1.rows.find(r => r.key === 'ship.base')!.geschaetzt && o1.rows.find(r => r.key === 'pcb.base.2')!.own === undefined, 'überschriebene Zeile heißt „eigener Wert“, andere bleiben')
const co = compareFabs(small, own), cj = co.columns[0].results[1]
ok(co.columns[0].ownRows === 2 && cj.shipping.min >= 7 && cj.shipping.min < c.columns[0].results[1].shipping.min, 'eigene Werte gehen in die Rechnung ein')
const back = sanitizeFabCompare(JSON.parse(JSON.stringify({ ...own, finish: 'enig', lead: 'bla', overrides: { ...own.overrides, jlcpcb: { ...own.overrides.jlcpcb, 'gibt.es.nicht': { min: 1, max: 2 }, 'asm.ext': { min: 'x', max: 1 } }, fremd: { a: { min: 1, max: 1 } } } })))
ok(back?.finish === 'enig' && back.lead === undefined && !back.overrides!.fremd && !back.overrides!.jlcpcb['gibt.es.nicht'] && !back.overrides!.jlcpcb['asm.ext'] && back.overrides!.jlcpcb['ship.base'].min === 7, 'kaputte Einträge fallen weg')
const proj = { ...small, fabCompare: { ...own, finish: 'enig' as const } }
const loaded = loadProject(saveProject(proj))
ok(loaded.fabCompare?.finish === 'enig' && loaded.fabCompare.overrides?.jlcpcb['asm.joint'].min === 0.01, 'wird mit dem Projekt gespeichert und gelesen')
ok(loadProject(saveProject(small)).fabCompare === undefined, 'alte Projekte laden unverändert')
ok(checkLimits(jlc, st).length === 0, 'Standardplatine passt zu JLCPCB')

console.log(failed ? `\n${failed} FEHLER` : '\nFertigervergleich: alles in Ordnung')
process.exit(failed ? 1 : 0)
