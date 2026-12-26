// Bauteiltabelle (Feldtabelle): Wert, Footprint, LCSC-Nummer, Hersteller, „nicht bestücken" in Schaltplan und Platine zugleich.
//   npx tsx tests/fields.ts
import { importBoard } from '../src/core/importBoard'
import { applyFieldEdits, customFieldKeys, groupRows, lacksLcsc, partRows, planFieldEdits, planLines, positionCount, refRange, sortRows, type FieldEdit } from '../src/core/schematic/fields'
import { buildNetlist, emptySchematic, type SchSymbol, type Schematic } from '../src/core/schematic/schematic'
import { applyEco, ecoPlan } from '../src/core/schematic/eco'
import { rotateFootprint } from '../src/core/edit/edit'
import { syncToBoard } from '../src/core/schematic/toBoard'
import { bomLines, jlcBomCsv, jlcCplCsv, lcscOf, manufacturerOf, mpnOf, setLcsc } from '../src/core/export/jlc'
import { assemblyKind, orderCheck } from '../src/core/export/order'
import { loadProject, saveProject } from '../src/core/edit/project'
import type { LibSymbol } from '../src/core/library/kicadLib'
import type { Board, Footprint } from '../src/core/model'
import { pendingCell } from '../src/renderer/src/schematic/pendingCell'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }

// ---------- Aufbau: Platine aus KiCad-Text, Schaltplan ohne Drähte ----------
const R = (ref: string, x: number, n1: [number, string], n2: [number, string], value = '10k', lib = 'Resistor_SMD:R_0603_1608Metric', extra = '') => `(footprint "${lib}" (layer "F.Cu") (at ${x} 10) (property "Reference" "${ref}") (property "Value" "${value}") ${extra} (attr smd)
  (pad "1" smd roundrect (at -0.825 0) (size 0.8 0.95) (layers "F.Cu" "F.Paste" "F.Mask") (roundrect_rratio 0.25) (net ${n1[0]} "${n1[1]}"))
  (pad "2" smd roundrect (at 0.825 0) (size 0.8 0.95) (layers "F.Cu" "F.Paste" "F.Mask") (roundrect_rratio 0.25) (net ${n2[0]} "${n2[1]}")))`
const pcb = `(kicad_pcb (version 20221018) (generator test) (general (thickness 1.6)) (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (44 "Edge.Cuts" user))
  (net 0 "") (net 1 "A") (net 2 "B") (net 3 "GND") (net 4 "C")
  ${R('R1', 10, [1, 'A'], [2, 'B'], '10k', 'Resistor_SMD:R_0603_1608Metric', '(property "Datasheet" "~")')}
  ${R('R2', 20, [2, 'B'], [3, 'GND'], '10k', 'Resistor_SMD:R_0603_1608Metric', '(property "LCSC Part #" "c25804")')}
  ${R('C1', 30, [3, 'GND'], [4, 'C'], '100n', 'Capacitor_SMD:C_0603_1608Metric')}
  (footprint "MountingHole:MountingHole_3.2mm_M3" (layer "F.Cu") (at 36 16) (property "Reference" "H1") (property "Value" "MountingHole")
    (pad "" np_thru_hole circle (at 0 0) (size 3.2 3.2) (drill 3.2) (layers "*.Cu" "*.Mask")))
  (segment (start 10.825 10) (end 10.825 13) (width 0.25) (layer "F.Cu") (net 2)) (segment (start 10.825 13) (end 19.175 13) (width 0.25) (layer "F.Cu") (net 2)) (segment (start 19.175 13) (end 19.175 10) (width 0.25) (layer "F.Cu") (net 2))
  (segment (start 20.825 10) (end 20.825 6) (width 0.25) (layer "F.Cu") (net 3))
  (gr_rect (start 0 0) (end 40 20) (stroke (width 0.1) (type default)) (fill none) (layer "Edge.Cuts")))`
const pcbOnly: Board = importBoard('f.kicad_pcb', new TextEncoder().encode(pcb))

const twoPin = (name: string, ref: string, props: Record<string, string> = {}): LibSymbol => ({
  name, extends: '', props: { Reference: ref, Value: name, ...props }, units: 1,
  shapes: [{ unit: 0, t: 'rect', a: { x: -1.016, y: -2.54 }, b: { x: 1.016, y: 2.54 }, fill: 'none' }],
  pins: [
    { num: '1', name: '~', type: 'passive', at: { x: 0, y: 3.81 }, rot: 270, len: 1.27, unit: 1, hidden: false },
    { num: '2', name: '~', type: 'passive', at: { x: 0, y: -3.81 }, rot: 90, len: 1.27, unit: 1, hidden: false }
  ]
})
const DUAL: LibSymbol = {
  name: 'Dual', extends: '', props: { Reference: 'U', Value: 'Dual' }, units: 2, shapes: [],
  pins: [
    { num: '1', name: 'OUT', type: 'output', at: { x: 5.08, y: 0 }, rot: 180, len: 2.54, unit: 1, hidden: false },
    { num: '7', name: 'OUT', type: 'output', at: { x: 5.08, y: 0 }, rot: 180, len: 2.54, unit: 2, hidden: false }
  ]
}
let x = 0
const sym = (def: string, ref: string, value: string, footprint: string, more: Partial<SchSymbol> = {}): SchSymbol => ({ def, ref, value, footprint, at: { x: (x += 20.32), y: 25.4 }, rot: 0, mirror: false, unit: 1, ...more })
const SOIC = 'Package_SO:SOIC-8_3.9x4.9mm_P1.27mm'
const sch: Schematic = {
  ...emptySchematic(),
  defs: { 'Device:R': twoPin('R', 'R'), 'Device:C': twoPin('C', 'C'), 'X:Dual': DUAL, 'LCSC:C9999': twoPin('X', 'U', { LCSC: 'C9999', MPN: 'ABC' }) },
  symbols: [
    sym('Device:R', 'R1', '10k', 'Resistor_SMD:R_0603_1608Metric'), sym('Device:R', 'R2', '10k', 'Resistor_SMD:R_0603_1608Metric'),
    sym('Device:R', 'R3', '1k', 'Resistor_SMD:R_0603_1608Metric', { props: { LCSC: 'C21190' } }), sym('Device:C', 'C1', '100n', 'Capacitor_SMD:C_0603_1608Metric'),
    sym('X:Dual', 'U1', 'Dual', SOIC), sym('X:Dual', 'U1', 'Dual', '', { unit: 2 }),
    sym('LCSC:C9999', 'U2', 'X', '')
  ]
}
const base: Board = { ...pcbOnly, schematic: sch }
const fpLib = new Map<string, Footprint>([['Resistor_SMD:R_0603_1608Metric', pcbOnly.footprints[0]]])
fpLib.set('Resistor_SMD:R_0805_2012Metric', { ...pcbOnly.footprints[0], lib: 'Resistor_SMD:R_0805_2012Metric', pads: pcbOnly.footprints[0].pads.map(p => ({ ...p, size: { x: 1.0, y: 1.3 }, local: { x: p.local.x * 1.15, y: 0 } })) })
fpLib.set('Capacitor_SMD:C_0805_2012Metric', { ...pcbOnly.footprints[2], lib: 'Capacitor_SMD:C_0805_2012Metric' })
fpLib.set('LCSC:C123', { ...pcbOnly.footprints[0], lib: 'LCSC:C123', props: { LCSC: 'C123', MPN: 'M1', Manufacturer: 'Yageo' } })

const row = (b: Board, ref: string) => partRows(b).find(r => r.ref === ref)!
const symOf = (b: Board, ref: string) => b.schematic!.symbols.find(y => y.ref === ref)!
const fpOf = (b: Board, ref: string) => b.footprints.find(f => f.ref === ref)!
const run = (b: Board, edits: FieldEdit[], fps = new Map<string, Footprint>()) => applyFieldEdits(b, planFieldEdits(b, edits, fps), fps)

console.log('Teilenummern lesen und schreiben')
ok(lcscOf({ 'JLCPCB Part #': ' c5 ' }) === 'C5' && lcscOf({ LCSC: 'abc' }) === '', 'LCSC-Nummer: andere Schreibweise, klein, mit Leerzeichen; ungültige zählt nicht')
ok(mpnOf({ 'Manufacturer Part': 'X1' }) === 'X1' && manufacturerOf({ Hersteller: 'Yageo' }) === 'Yageo' && mpnOf({ Manufacturer: 'Y' }) === '', 'Hersteller-Teilenummer und Hersteller (auch der alte Schlüssel „Hersteller")')
ok(JSON.stringify(setLcsc({ 'LCSC Part #': 'C1', Bemerkung: 'x' }, 'c2')) === '{"Bemerkung":"x","LCSC":"C2"}' && !('LCSC' in setLcsc({ LCSC: 'C1' }, '')), 'Setzen entfernt andere Schreibweisen, leer löscht')

console.log('Tabelle')
const rows = partRows(base)
ok(rows.map(r => r.ref).join() === 'C1,H1,R1,R2,R3,U1,U2', 'alle Bauteile aus Schaltplan und Platine, natürlich sortiert, U1 einmal: ' + rows.map(r => r.ref).join())
ok(row(base, 'R3').inSch && !row(base, 'R3').onBoard && row(base, 'H1').onBoard && !row(base, 'H1').inSch && row(base, 'H1').kind === 'none', 'R3 nur im Schaltplan, H1 nur auf der Platine (wird nicht bestückt)')
ok(row(base, 'U1').footprint === SOIC && !row(base, 'U1').dupRef, 'mehrteiliges Bauteil: Footprint aus Teil 1, kein doppelter Bezeichner')
ok(sortRows([{ ...row(base, 'R1'), ref: 'R10' }, row(base, 'R2')], 'ref').map(r => r.ref).join() === 'R2,R10' && sortRows(rows, 'value', -1)[0].value === 'X', 'natürlich sortieren: R2 vor R10; umgedreht nach Wert')
ok(row(base, 'R2').lcsc === 'C25804' && !row(base, 'R2').conflicts.includes('lcsc') && row(base, 'R2').oneSided.lcsc === 'pcb', 'R2: Nummer aus „LCSC Part #" (klein geschrieben), nur auf der Platine – kein Konflikt')
ok(row(base, 'U2').lcsc === 'C9999' && row(base, 'U2').mpn === 'ABC', 'U2: Nummer und MPN aus der Symbolzeichnung (Online-Symbol)')
const clash: Board = { ...base, schematic: { ...sch, symbols: sch.symbols.map(y => y.ref === 'R2' ? { ...y, props: { LCSC: 'C1' } } : y) } }
ok(row(clash, 'R2').conflicts.includes('lcsc') && row(clash, 'R2').lcsc === 'C1', 'verschiedene Nummern auf beiden Seiten: Konflikt, angezeigt wird der Schaltplan')
const groups = groupRows(rows)
const g = groups.find(x => x.refs.includes('R1'))!
ok(g.refs.join() === 'R1,R2' && g.mixed.includes('lcsc') && groups.find(x => x.refs.includes('R3'))!.refs.length === 1, 'gleiche Bauteile (10k, R_0603) zusammengefasst, LCSC-Nummer verschieden; R3 allein')
ok(refRange(['R7', 'R2', 'R1', 'R3', 'R4', 'C1']) === 'C1, R1–R4, R7' && refRange(['R1', 'R2']) === 'R1, R2', 'Bezeichner kurz: C1, R1–R4, R7')

console.log('Planen')
const p1 = planFieldEdits(base, [{ refs: ['R1', 'R2'], field: 'lcsc', value: ' c25804 ' }])
ok(p1.changes.length === 1 && p1.changes[0].ref === 'R1' && p1.changes[0].to === 'C25804', 'R1 bekommt die Nummer (groß, getrimmt)')
ok(p1.heals.some(h => h.ref === 'R2' && h.field === 'lcsc' && h.side === 'sch') && p1.heals.some(h => h.ref === 'R2' && h.side === 'pcb'), 'R2: Nummer bleibt, wird im Schaltplan ergänzt und auf der Platine unter „LCSC" geschrieben')
ok(planLines(p1).join(' | ') === '1 Änderung: 1 LCSC-Nummer | 1 Angabe wird auf der anderen Seite ergänzt', 'Zusammenfassung: ' + planLines(p1).join(' | '))
const bad = planFieldEdits(base, [{ refs: ['R1'], field: 'lcsc', value: 'X123' }])
ok(bad.invalid.length === 1 && bad.changes.length === 0 && /LCSC-Nummer/.test(bad.invalid[0].why), 'ungültige LCSC-Nummer wird nicht übernommen')
const unk = planFieldEdits(base, [{ refs: ['X9'], field: 'value', value: '1' }])
ok(unk.invalid.length === 1 && /unbekannt/.test(unk.invalid[0].why), 'unbekannter Bezeichner: ' + unk.invalid[0]?.why)

console.log('LCSC-Nummer übernehmen')
const r1 = applyFieldEdits(base, p1, new Map())
let b = r1.board
ok(symOf(b, 'R1').props?.LCSC === 'C25804' && fpOf(b, 'R1').props.LCSC === 'C25804', 'R1: Schaltplan und Platine')
ok(symOf(b, 'R2').props?.LCSC === 'C25804' && !('LCSC Part #' in fpOf(b, 'R2').props) && fpOf(b, 'R2').props.LCSC === 'C25804', 'R2: Schaltplan ergänzt, Platine unter dem festen Schlüssel')
ok(jlcBomCsv(b).includes('"R1,R2"') && jlcBomCsv(b).includes('C25804'), 'BOM: R1 und R2 in einer Position mit Nummer')
ok(fpOf(base, 'R1').props.LCSC === undefined && symOf(base, 'R1').props === undefined && b.edited === base.edited, 'Ausgangsstand unverändert; ohne Bauformtausch bleibt das Kupfer unberührt')

console.log('Löschen')
b = run(base, [{ refs: ['U2'], field: 'lcsc', value: '' }]).board
ok(symOf(b, 'U2').props?.LCSC === '' && row(b, 'U2').lcsc === '' && row(b, 'U2').mpn === 'ABC', 'U2: bewusst leer, damit die Nummer nicht aus der Symbolzeichnung zurückkommt; MPN bleibt')
b = run(run(base, [{ refs: ['R1'], field: 'lcsc', value: 'C5' }]).board, [{ refs: ['R1'], field: 'lcsc', value: '' }]).board
ok(!('LCSC' in (symOf(b, 'R1').props ?? {})) && !('LCSC' in fpOf(b, 'R1').props), 'R1: Nummer gesetzt und wieder gelöscht – auf beiden Seiten weg')

console.log('Nicht bestücken')
ok(orderCheck(base).items.some(i => /ohne LCSC/.test(i.title) && i.refs?.includes('C1') && i.go === 'fields'), 'vorher: C1 steht unter „ohne LCSC-Nummer" (Sprung in die Tabelle)')
const dnp = run(base, [{ refs: ['C1'], field: 'dnp', value: true }]).board
ok(symOf(dnp, 'C1').dnp === true && fpOf(dnp, 'C1').dnp === true && buildNetlist(dnp.schematic!).parts.find(p => p.ref === 'C1')!.dnp === true, 'C1: Symbol, Footprint und Netzliste')
ok(!bomLines(dnp).some(l => l.refs.includes('C1')) && !jlcCplCsv(dnp).split('\r\n').some(l => l.startsWith('C1,')) && assemblyKind(fpOf(dnp, 'C1')) === 'none', 'fehlt in BOM und Bestückungsliste')
ok(!orderCheck(dnp).items.some(i => /ohne LCSC/.test(i.title) && i.refs?.includes('C1')), 'Bestellampel fragt nicht mehr nach seiner Nummer')
const back = run(dnp, [{ refs: ['C1'], field: 'dnp', value: false }]).board
ok(!('dnp' in symOf(back, 'C1')) && fpOf(back, 'C1').dnp === false, 'wieder bestücken: Feld im Schaltplan entfernt, Platine false')

console.log('Mehrteilige Bauteile')
b = run(base, [{ refs: ['U1'], field: 'lcsc', value: 'C123' }]).board
ok(b.schematic!.symbols.filter(y => y.ref === 'U1').every(y => y.props?.LCSC === 'C123'), 'Nummer an beiden Teilen von U1')
const half: Board = { ...base, schematic: { ...sch, symbols: sch.symbols.map(y => y.ref === 'U1' && y.unit === 2 ? { ...y, dnp: true } : y) } }
ok(buildNetlist(half.schematic!).parts.find(p => p.ref === 'U1')!.dnp === true && row(half, 'U1').dnp, 'ein Teil „nicht bestücken" genügt für das Bauteil')

console.log('Wert')
b = run(base, [{ refs: ['R1'], field: 'value', value: '22k' }]).board
ok(symOf(b, 'R1').value === '22k' && fpOf(b, 'R1').value === '22k' && fpOf(b, 'R1').props.Value === '22k', 'Schaltplan, Platine und KiCad-Angabe „Value"')
ok(!ecoPlan(b, buildNetlist(b.schematic!)).changes.some(c => c.kind === 'value' && c.ref === 'R1'), 'der Abgleich findet danach keinen Unterschied')

console.log('Bauform tauschen')
const ID = 'Resistor_SMD:R_0805_2012Metric'
const sp = planFieldEdits(base, [{ refs: ['R2'], field: 'footprint', value: ID }], fpLib)
ok(sp.swaps.length === 1 && sp.swaps[0].onBoard && sp.swaps[0].tracks === 4 && sp.swaps[0].padsWithoutNet.length === 0, `Vorschau: R2 wird getauscht, ${sp.swaps[0]?.tracks} Leiterbahnen hängen daran`)
ok(/R2: R_0603_1608Metric → R_0805_2012Metric, 4 Leiterbahnen hängen daran/.test(planLines(sp).join(' | ')), 'Zusammenfassung nennt Tausch und Leiterbahnen')
const sw = applyFieldEdits(base, sp, fpLib)
b = sw.board
const o2 = fpOf(base, 'R2'), n2 = fpOf(b, 'R2')
ok(n2.props.FootprintId === ID && Math.abs(n2.pads[0].size.x - 1.0) < 1e-6 && symOf(b, 'R2').footprint === ID, 'neue Bauform im Schaltplan und auf der Platine')
ok(Math.abs(n2.at.x - o2.at.x) < 1e-6 && Math.abs(n2.at.y - o2.at.y) < 1e-6 && n2.rot === o2.rot && n2.side === o2.side, 'an derselben Stelle, gleiche Drehung und Seite')
ok(b.nets[n2.pads.find(p => p.num === '1')!.net] === 'B' && b.nets[n2.pads.find(p => p.num === '2')!.net] === 'GND', 'Pads behalten ihre Netze (Schaltplan ohne Drähte)')
ok(lcscOf(o2.props) === 'C25804' && lcscOf(n2.props) === '' && n2.props.Value === o2.props.Value && b.edited === true, 'die Bestellnummer der alten Bauform fällt weg; die Platine gilt als bearbeitet')
ok(!ecoPlan(b, buildNetlist(b.schematic!)).changes.some(c => c.kind === 'footprint' && c.ref === 'R2'), 'der Abgleich findet keinen Bauform-Unterschied mehr')
// „nicht bestücken" geht beim Tausch nicht verloren
b = run(run(base, [{ refs: ['C1'], field: 'dnp', value: true }]).board, [{ refs: ['C1'], field: 'footprint', value: 'Capacitor_SMD:C_0805_2012Metric' }], fpLib).board
ok(fpOf(b, 'C1').dnp === true && fpOf(b, 'C1').props.FootprintId === 'Capacitor_SMD:C_0805_2012Metric' && !bomLines(b).some(l => l.refs.includes('C1')), 'C1: nach dem Tausch weiter „nicht bestücken"')
// LCSC-Footprint bringt seine Nummern mit
const lp = planFieldEdits(base, [{ refs: ['R1'], field: 'footprint', value: 'LCSC:C123' }], fpLib)
ok(lp.changes.some(c => c.ref === 'R1' && c.field === 'lcsc' && c.to === 'C123') && lp.changes.some(c => c.field === 'mpn' && c.to === 'M1'), 'Vorschau: LCSC-Footprint setzt Nummer und MPN')
b = applyFieldEdits(base, lp, fpLib).board
ok(fpOf(b, 'R1').props.LCSC === 'C123' && fpOf(b, 'R1').props.MPN === 'M1' && fpOf(b, 'R1').props.Manufacturer === 'Yageo' && symOf(b, 'R1').props?.LCSC === 'C123' && symOf(b, 'R1').props?.MPN === 'M1', 'R1 → LCSC:C123: Nummer, MPN und Hersteller auf beiden Seiten')
b = run(base, [{ refs: ['R1'], field: 'footprint', value: 'LCSC:C123' }, { refs: ['R1'], field: 'lcsc', value: 'C777' }], fpLib).board
ok(fpOf(b, 'R1').props.LCSC === 'C777' && symOf(b, 'R1').props?.LCSC === 'C777' && fpOf(b, 'R1').props.MPN === undefined, 'mit eigener Nummer C777: die gilt auf beiden Seiten, MPN des LCSC-Footprints nicht')
// Quelle fehlt: nur im Schaltplan eingetragen
const miss = run(base, [{ refs: ['R2'], field: 'footprint', value: ID }])
ok(symOf(miss.board, 'R2').footprint === ID && fpOf(miss.board, 'R2').lib === o2.lib && fpOf(miss.board, 'R2').props.FootprintId === o2.props.FootprintId && /nicht gefunden/.test(miss.notes[0] ?? ''), 'Footprint nicht geladen: nur im Schaltplan, Hinweis „nicht gefunden"')

console.log('Eigene Felder')
b = run(sw.board, [{ refs: ['R1'], field: 'prop:Bemerkung', value: 'handbestückt' }]).board
ok(symOf(b, 'R1').props?.Bemerkung === 'handbestückt' && fpOf(b, 'R1').props.Bemerkung === 'handbestückt', 'eigenes Feld auf beiden Seiten')
const keys = customFieldKeys(partRows(b))
ok(keys.includes('Bemerkung') && !['Datasheet', 'FootprintId', 'Reference', 'Value', 'LCSC Part #'].some(k => keys.includes(k)), 'feste Schlüssel sind keine eigenen Felder: ' + keys.join())
b = run(b, [{ refs: ['R1'], field: 'prop:Bemerkung', value: '' }]).board
ok(!('Bemerkung' in (symOf(b, 'R1').props ?? {})) && !('Bemerkung' in fpOf(b, 'R1').props), 'leerer Wert löscht das Feld auf beiden Seiten')
ok(planFieldEdits(base, [{ refs: ['R1'], field: 'prop:Datasheet', value: 'x' }]).invalid.length === 1, 'festes Feld lässt sich nicht als eigenes setzen')

console.log('Nur Platine')
const po = run(pcbOnly, [{ refs: ['R1'], field: 'dnp', value: true }])
ok(fpOf(po.board, 'R1').dnp === true && po.board.schematic === undefined, 'ohne Schaltplan: nur die Platine, es entsteht kein Schaltplan')

console.log('Projektdatei')
const saved = run(dnp, [{ refs: ['C1'], field: 'lcsc', value: 'C14663' }]).board
const re = loadProject(saveProject(saved))
ok(symOf(re, 'C1').dnp === true && symOf(re, 'C1').props?.LCSC === 'C14663' && fpOf(re, 'C1').dnp === true, '„nicht bestücken" und Nummer werden gespeichert und gelesen')
ok(partRows(loadProject(saveProject(base))).every(r => !r.dnp), 'alte Datei ohne das Feld: alles wird bestückt')

console.log('Auf die Platine übernehmen')
const pre = run(base, [{ refs: ['R3'], field: 'dnp', value: true }]).board
const withU2: Schematic = { ...pre.schematic!, symbols: pre.schematic!.symbols.map(y => y.ref === 'U2' ? { ...y, footprint: 'Resistor_SMD:R_0603_1608Metric' } : y.ref === 'R1' ? { ...y, props: { MPN: 'RC0603' } } : y) }
const sy = syncToBoard(pre, buildNetlist(withU2), fpLib)
ok(sy.placed.includes('R3') && fpOf(sy.board, 'R3').dnp === true && fpOf(sy.board, 'R3').props.LCSC === 'C21190', 'R3 kommt neu auf die Platine: „nicht bestücken" und Nummer gehen mit')
ok(fpOf(sy.board, 'U2').props.LCSC === 'C9999', 'U2: Nummer aus der Symbolzeichnung landet am Footprint')
ok(fpOf(sy.board, 'R1').props.MPN === undefined, 'vorhandenes R1 bleibt unverändert (Abgleich vorhandener Teile über die Tabelle)')
const cleared = run(base, [{ refs: ['U2'], field: 'lcsc', value: '' }]).board
const sy2 = syncToBoard(cleared, buildNetlist({ ...cleared.schematic!, symbols: cleared.schematic!.symbols.map(y => y.ref === 'U2' ? { ...y, footprint: 'Resistor_SMD:R_0603_1608Metric' } : y) }), fpLib)
ok(!('LCSC' in fpOf(sy2.board, 'U2').props), 'bewusst leere Nummer geht nicht als leerer Wert auf die Platine')
// LCSC-Footprint mit eigener Nummer: eine bewusst gelöschte Nummer kommt auch von dort nicht zurück
const lcscLib = new Map(fpLib).set('LCSC:C9999', { ...pcbOnly.footprints[0], lib: 'LCSC:C9999', props: { 'LCSC Part #': 'C9999', MPN: 'XYZ' } })
const viaLcsc = (b0: Board) => ({ ...b0.schematic!, symbols: b0.schematic!.symbols.map(y => y.ref === 'U2' ? { ...y, footprint: 'LCSC:C9999' } : y) })
const keepNum = syncToBoard(base, buildNetlist(viaLcsc(base)), lcscLib).board
ok(lcscOf(fpOf(keepNum, 'U2').props) === 'C9999' && fpOf(keepNum, 'U2').props.MPN === 'ABC', 'ohne Löschen: Nummer bleibt, MPN aus dem Symbol gilt vor der des Footprints')
const clr = run({ ...base, schematic: viaLcsc(base) }, [{ refs: ['U2'], field: 'lcsc', value: '' }]).board
const sy3 = syncToBoard(clr, buildNetlist(clr.schematic!), lcscLib).board
ok(lcscOf(fpOf(sy3, 'U2').props) === '' && !('LCSC Part #' in fpOf(sy3, 'U2').props) && row(sy3, 'U2').lcsc === '', 'gelöschte Nummer: auch die Nummer des LCSC-Footprints (andere Schreibweise) fällt weg, die Tabelle zeigt keine')
ok(bomLines(sy3).find(l => l.refs.includes('U2'))?.lcsc === '', 'U2 steht ohne Nummer in der Stückliste')
const aliasLib = new Map(fpLib).set('Resistor_SMD:R_0603_1608Metric', { ...pcbOnly.footprints[0], props: { 'JLCPCB Part #': 'C1' } })
ok(lcscOf(fpOf(syncToBoard(base, buildNetlist(sch), aliasLib).board, 'R3').props) === 'C21190', 'R3: die Nummer des Symbols gilt, nicht die des Footprints unter anderer Schreibweise')

console.log('Ohne LCSC-Nummer und Positionen')
const schOnlyNum: Board = { ...base, schematic: { ...sch, symbols: sch.symbols.map(y => y.ref === 'C1' ? { ...y, props: { LCSC: 'C14663' } } : y) } }
const lampRefs = (b0: Board) => orderCheck(b0).items.find(i => /ohne LCSC/.test(i.title))?.refs ?? []
ok(row(schOnlyNum, 'C1').lcsc === 'C14663' && row(schOnlyNum, 'C1').oneSided.lcsc === 'sch' && lampRefs(schOnlyNum).join() === 'C1,R1', 'C1: Nummer nur im Schaltplan – die Bestellampel meldet C1 und R1')
ok(partRows(schOnlyNum).filter(lacksLcsc).map(r => r.ref).join() === 'C1,R1,U1', 'Filter „ohne LCSC-Nr." zeigt C1 auch (dazu R1 und U1 ohne Nummer, nicht R3/U2 mit Nummer im Schaltplan, nicht H1)')
const healed = run(schOnlyNum, [{ refs: ['C1'], field: 'lcsc', value: 'C14663' }]).board
ok(fpOf(healed, 'C1').props.LCSC === 'C14663' && lampRefs(healed).join() === 'R1' && !partRows(healed).filter(lacksLcsc).some(r => r.ref === 'C1'), 'gleiche Nummer setzen (Fehlende Seite ergänzen) trägt sie auf der Platine nach')
const pos = run(pcbOnly, [{ refs: ['C1'], field: 'dnp', value: true }]).board
ok(positionCount(partRows(pos)) === 2 && bomLines(pos).length === 2 && groupRows(partRows(pos).filter(r => !r.dnp && r.kind !== 'none')).length === 1, 'Positionen wie die Stückliste: R1 und R2 (Nummer verschieden) sind zwei, C1 (nicht bestücken) und H1 zählen nicht')
ok(positionCount(partRows(sw.board)) === bomLines(sw.board).length + 3, 'mit Schaltplan: dazu R3, U1 und U2, die erst noch auf die Platine kommen')

// Bauteile auf der Platine zählen mit den Angaben der Platine – daraus entsteht die Stückliste (R1 und R2: beide 10k in 0603)
const numOnlySch: Board = { ...base, schematic: { ...sch, symbols: sch.symbols.map(y => y.ref === 'R1' || y.ref === 'R2' ? { ...y, props: { LCSC: 'C25804' } } : y) }, footprints: base.footprints.map(f => f.ref === 'R2' ? { ...f, props: { ...f.props, LCSC: 'C25804' } } : f.ref === 'R1' ? { ...f, props: { ...f.props, LCSC: '' } } : f) }
const boardOnly = (b0: Board) => partRows(b0).filter(r => r.onBoard)
ok(bomLines(numOnlySch).filter(l => l.refs.some(r => /^R[12]$/.test(r))).length === 2 && positionCount(boardOnly(numOnlySch)) === bomLines(numOnlySch).length, 'Nummer von R1 nur im Schaltplan: Stückliste und Zählung führen R1 und R2 als zwei Positionen')
const dnpOnlySch: Board = { ...base, schematic: { ...sch, symbols: sch.symbols.map(y => y.ref === 'C1' ? { ...y, dnp: true } : y) } }
ok(positionCount(boardOnly(dnpOnlySch)) === bomLines(dnpOnlySch).length, '„nicht bestücken" nur im Schaltplan: die Stückliste führt C1 noch, die Zählung auch')
// „edited" heißt: Das Kupfer passt vielleicht nicht mehr zur Füllung. Felder ändern daran nichts, ein Bauformtausch schon.
const plain = { ...base, edited: undefined }
ok(!run(plain, [{ refs: ['R1'], field: 'lcsc', value: 'C1' }, { refs: ['R1'], field: 'value', value: '22k' }, { refs: ['C1'], field: 'dnp', value: true }]).board.edited, 'Teilenummer, Wert und „nicht bestücken" melden die Kupferflächen nicht als veraltet')
ok(run(plain, [{ refs: ['R2'], field: 'footprint', value: 'Resistor_SMD:R_0805_2012Metric' }], fpLib).board.edited === true, 'der Tausch der Bauform schon')

console.log('Eigenes 3D-Modell beim Bauformtausch')
const model = (ref: string, at: { x: number; y: number }, rot: number) => ({ key: 'k-' + ref, name: ref + '.step', at, rot, rx: 0, ry: 0, rz: 0, dz: 0, side: 'top' as const, ref })
const with3d: Board = { ...base, models3d: [model('R2', { x: 20, y: 10 }, 0), model('R1', { x: 10, y: 10 }, 0)] }
const m3 = (b0: Board, ref: string) => b0.models3d!.find(m => m.ref === ref)!
const t3 = run(with3d, [{ refs: ['R2'], field: 'footprint', value: ID }], fpLib)
ok(m3(t3.board, 'R2').at.x === 20 && m3(t3.board, 'R2').at.y === 10 && m3(t3.board, 'R2').rot === 0 && m3(t3.board, 'R1') === m3(with3d, 'R1'), `Modell bleibt bei (20, 10), 0° (ist ${m3(t3.board, 'R2').at.x}, ${m3(t3.board, 'R2').at.y}, ${m3(t3.board, 'R2').rot}°)`)
ok(/R2: Das eigene 3D-Modell bleibt an seinem Platz/.test(t3.notes.join(' ')), 'Hinweis sagt, dass das Modell an seinem Platz bleibt')
const turned = rotateFootprint(with3d, with3d.footprints.findIndex(f => f.ref === 'R2'), 90)
const t4 = run(turned, [{ refs: ['R2'], field: 'footprint', value: ID }], fpLib).board
ok(Math.abs(m3(t4, 'R2').at.x - 20) < 1e-9 && Math.abs(m3(t4, 'R2').at.y - 10) < 1e-9 && m3(t4, 'R2').rot === 90 && fpOf(t4, 'R2').rot === 90, `gedrehtes Bauteil: Modell bleibt bei (20, 10), 90° (ist ${m3(t4, 'R2').at.x.toFixed(2)}, ${m3(t4, 'R2').at.y.toFixed(2)}, ${m3(t4, 'R2').rot}°)`)
const ecoSch: Schematic = { ...sch, symbols: sch.symbols.map(y => y.ref === 'R2' ? { ...y, footprint: ID } : y) }
const ecoNl = buildNetlist(ecoSch), ecoP = ecoPlan(turned, ecoNl, fpLib)
const ecoR = applyEco(turned, ecoSch, ecoNl, ecoP, Object.fromEntries(ecoP.changes.map(c => [c.id, c.id === 'fp:R2'])), {}, fpLib)
ok(fpOf(ecoR.board, 'R2').props.FootprintId === ID && Math.abs(m3(ecoR.board, 'R2').at.x - 20) < 1e-9 && m3(ecoR.board, 'R2').rot === 90 && /3D-Modell bleibt/.test(ecoR.notes.join(' ')), 'Abgleich (ECO) tauscht genauso: Modell bleibt, mit Hinweis')

console.log('Angefangene Zelle beim Schließen und Übernehmen')
{
  const c = pendingCell(), log: string[] = []
  const a = () => { log.push('a') }, b = () => { log.push('b') }
  c.open(a)
  ok(c.flush() && log.join() === 'a', 'eine getippte, noch nicht verlassene Zelle wird vor dem Schließen eingetragen')
  ok(!c.flush() && log.length === 1, 'und nur einmal')
  c.open(a); c.open(b); c.close(a); c.flush()
  ok(log.join() === 'a,b', 'das Verlassen der alten Zelle löscht nicht die neue Eingabe')
  c.open(a); c.close(a)
  ok(!c.flush(), 'nach Enter oder Escape steht nichts mehr aus')
}
console.log(failed ? `\n${failed} FEHLER` : '\nBauteiltabelle: alles in Ordnung')
process.exit(failed ? 1 : 0)
