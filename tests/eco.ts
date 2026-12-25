// ECO-Abgleich Schaltplan ↔ Platine:  npx tsx tests/eco.ts
import { importBoard } from '../src/core/importBoard'
import { ecoPlan, applyEco, swapFootprint, type EcoChange } from '../src/core/schematic/eco'
import { emptySchematic, type Netlist, type Schematic } from '../src/core/schematic/schematic'
import { runDrc } from '../src/core/drc'
import { rulesOf } from '../src/core/rules'
import type { Board } from '../src/core/model'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }

const R = (ref: string, x: number, n1: [number, string], n2: [number, string], value = '10k', lib = 'Resistor_SMD:R_0603_1608Metric') => `(footprint "${lib}" (layer "F.Cu") (at ${x} 10) (property "Reference" "${ref}") (property "Value" "${value}") (attr smd)
  (pad "1" smd roundrect (at -0.825 0) (size 0.8 0.95) (layers "F.Cu" "F.Paste" "F.Mask") (roundrect_rratio 0.25) (net ${n1[0]} "${n1[1]}"))
  (pad "2" smd roundrect (at 0.825 0) (size 0.8 0.95) (layers "F.Cu" "F.Paste" "F.Mask") (roundrect_rratio 0.25) (net ${n2[0]} "${n2[1]}")))`
const pcb = `(kicad_pcb (version 20221018) (generator test) (general (thickness 1.6)) (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (44 "Edge.Cuts" user))
  (net 0 "") (net 1 "A") (net 2 "B") (net 3 "GND") (net 4 "C")
  ${R('R1', 10, [1, 'A'], [2, 'B'])} ${R('R2', 20, [2, 'B'], [3, 'GND'])} ${R('C9', 30, [3, 'GND'], [4, 'C'], '100n', 'Capacitor_SMD:C_0603_1608Metric')}
  (segment (start 10.825 10) (end 10.825 13) (width 0.25) (layer "F.Cu") (net 2)) (segment (start 10.825 13) (end 19.175 13) (width 0.25) (layer "F.Cu") (net 2)) (segment (start 19.175 13) (end 19.175 10) (width 0.25) (layer "F.Cu") (net 2))
  (segment (start 20.825 10) (end 20.825 6) (width 0.25) (layer "F.Cu") (net 3))
  (gr_rect (start 0 0) (end 40 20) (stroke (width 0.1) (type default)) (fill none) (layer "Edge.Cuts")))`
const board: Board = importBoard('e.kicad_pcb', new TextEncoder().encode(pcb))
const fpLib = new Map(board.footprints.slice(0, 1).map(f => ['Resistor_SMD:R_0603_1608Metric', f]))
fpLib.set('Resistor_SMD:R_0805_2012Metric', { ...board.footprints[0], lib: 'Resistor_SMD:R_0805_2012Metric', pads: board.footprints[0].pads.map(p => ({ ...p, size: { x: 1.0, y: 1.3 }, local: { x: p.local.x * 1.15, y: 0 } })) })

const netlist = (pins: Record<string, string>, parts: [string, string, string][]): Netlist => ({ nets: [], wireNet: [], issues: [], pinNet: new Map(Object.entries(pins)), parts: parts.map(([ref, value, footprint]) => ({ ref, value, footprint, def: 'Device:R' })) })
const sch: Schematic = { ...emptySchematic(), symbols: [['R1', '10k'], ['R2', '10k'], ['R3', '1k']].map(([ref, value]) => ({ def: 'Device:R', ref, value, footprint: 'Resistor_SMD:R_0603_1608Metric', at: { x: 0, y: 0 }, rot: 0, mirror: false, unit: 1 })) }
const find = <K extends EcoChange['kind']>(cs: EcoChange[], k: K, pred: (c: Extract<EcoChange, { kind: K }>) => boolean = () => true) => cs.find(c => c.kind === k && pred(c as Extract<EcoChange, { kind: K }>)) as Extract<EcoChange, { kind: K }> | undefined

console.log('Änderungsliste')
const nl1 = netlist({ 'R1:1': 'VIN', 'R1:2': 'MID', 'R2:1': 'MID', 'R2:2': 'GND', 'R3:1': 'VIN', 'R3:2': 'GND' }, [['R1', '22k', 'Resistor_SMD:R_0603_1608Metric'], ['R2', '10k', 'Resistor_SMD:R_0805_2012Metric'], ['R3', '1k', 'Resistor_SMD:R_0603_1608Metric']])
const plan = ecoPlan(board, nl1, fpLib)
const cs = plan.changes
ok(!!find(cs, 'add', c => c.ref === 'R3'), 'R3 neu im Schaltplan → hinzufügen')
ok(!!find(cs, 'remove', c => c.ref === 'C9'), 'C9 nur auf der Platine → entfernen (abwählbar)')
ok(!!find(cs, 'value', c => c.ref === 'R1' && c.sch === '22k' && c.pcb === '10k'), 'R1: Wert 10k → 22k')
ok(!!find(cs, 'footprint', c => c.ref === 'R2' && /0805/.test(c.sch)), 'R2: Bauform 0603 → 0805')
ok(!!find(cs, 'rename', c => c.from === 'B' && c.to === 'MID') && !!find(cs, 'rename', c => c.from === 'A' && c.to === 'VIN'), 'Netze B → MID und A → VIN als Umbenennung erkannt (nicht als Pad-Wechsel)')
ok(!find(cs, 'pads'), 'keine einzelnen Pad-Wechsel nötig')

console.log('Anwenden')
{
  const r = applyEco(board, sch, nl1, plan, { 'remove:C9': false }, {}, fpLib)
  const b = r.board
  ok(b.footprints.some(f => f.ref === 'C9') && b.footprints.some(f => f.ref === 'R3'), 'C9 bleibt (abgewählt), R3 gesetzt')
  ok(b.footprints.find(f => f.ref === 'R1')!.value === '22k', 'R1 hat den neuen Wert')
  const mid = b.nets.indexOf('MID')
  ok(mid > 0 && b.tracks.filter(t => t.net === mid).length === 3, 'Umbenennung: die Leiterbahn gehört weiter zum Netz (jetzt MID)')
  const r2 = b.footprints.find(f => f.ref === 'R2')!
  ok(/0805/.test(r2.props.FootprintId ?? '') && Math.abs(r2.at.x - 20) < 1e-6 && Math.abs(r2.pads[0].size.x - 1.0) < 1e-6, 'R2 mit neuer Bauform an alter Stelle')
  ok(r2.pads[0].net === mid && b.nets[r2.pads[1].net] === 'GND', 'R2 behält seine Netze')
  const drc = runDrc(b).violations.filter(v => v.kind === 'short')
  ok(drc.length === 0, 'kein Kurzschluss durch den Abgleich')
}
{
  const r = applyEco(board, sch, nl1, plan, {}, { 'value:R1': 'toSchematic', 'fp:R2': 'toSchematic' }, fpLib)
  ok(r.schematic.symbols.find(s => s.ref === 'R1')!.value === '10k' && r.board.footprints.find(f => f.ref === 'R1')!.value === '10k', 'Gegenrichtung: Schaltplan übernimmt den Wert der Platine')
  ok(/0603/.test(r.schematic.symbols.find(s => s.ref === 'R2')!.footprint) && r.board.footprints.find(f => f.ref === 'R2')!.pads[0].size.x < 1, 'Gegenrichtung: Schaltplan übernimmt die Bauform der Platine')
}

console.log('Umbenennen nimmt Netzfarbe und Netzstrom mit')
{
  const withRules: Board = { ...board, rules: { ...rulesOf(board), netColors: { A: '#123456' }, netCurrent: { A: 0.5 } } }
  const r = applyEco(withRules, sch, nl1, plan, {}, {}, fpLib).board
  ok(r.rules?.netColors?.VIN === '#123456' && !('A' in (r.rules?.netColors ?? {})) && r.rules?.netCurrent?.VIN === 0.5 && !('A' in (r.rules?.netCurrent ?? {})), 'A → VIN: Farbe #123456 und 0,5 A hängen jetzt an VIN')
}

console.log('Pads wechseln das Netz')
{
  // R2.2 von GND nach SENSE: der Stummel an R2.2 hängt an keinem anderen Pad → wandert mit
  const nl2 = netlist({ 'R1:1': 'A', 'R1:2': 'B', 'R2:1': 'B', 'R2:2': 'SENSE', 'C9:1': 'GND', 'C9:2': 'C' }, [['R1', '10k', ''], ['R2', '10k', ''], ['C9', '100n', '']])
  const p2 = ecoPlan(board, nl2, fpLib)
  const pc = find(p2.changes, 'pads', c => c.net === 'SENSE')
  ok(!!pc && pc.pads.length === 1 && pc.copper === 'follows', 'R2.2 → SENSE; Leiterbahn wandert mit')
  const b = applyEco(board, sch, nl2, p2, {}, {}, fpLib).board
  const sense = b.nets.indexOf('SENSE')
  ok(b.tracks.some(t => t.net === sense && t.a.y === 10 && t.b.y === 6), 'Stummel gehört jetzt zu SENSE')
  // R1.2 nach X, R2.1 bleibt B: die Leiterbahn verbindet beide → Konflikt
  const nl3 = netlist({ 'R1:1': 'A', 'R1:2': 'X', 'R2:1': 'B', 'R2:2': 'GND', 'C9:1': 'GND', 'C9:2': 'C' }, [['R1', '10k', ''], ['R2', '10k', ''], ['C9', '100n', '']])
  const p3 = ecoPlan(board, nl3, fpLib)
  ok(find(p3.changes, 'pads', c => c.net === 'X')?.copper === 'conflict', 'Bahn zwischen altem und neuem Netz wird als Konflikt gemeldet')
  const r3 = applyEco(board, sch, nl3, p3, {}, {}, fpLib)
  ok(r3.notes.some(n => /R1:2.*Kurzschluss/.test(n)) && r3.board.tracks.filter(t => t.net === board.nets.indexOf('B')).length === 3, 'Kupfer bleibt beim alten Netz, Hinweis zum Neuführen')
}

console.log('Sperrbereich eines Bauteils bleibt beim Tausch liegen und geht mit dem Bauteil')
{
  const poly = [{ x: 18, y: 13 }, { x: 20, y: 13 }, { x: 20, y: 15 }, { x: 18, y: 15 }], area = (part?: string) => ({ layer: '*', poly, keepout: true, ...(part ? { part } : {}) })
  const guarded: Board = { ...board, pourCutouts: [area('R2'), area()] }, src = [...fpLib.values()].find(f => f.pads.length === 2)!
  const turned: Board = { ...guarded, footprints: guarded.footprints.map(f => f.ref === 'R2' ? { ...f, rot: 90 } : f) }
  for (const b of [guarded, turned]) ok(JSON.stringify(swapFootprint(b, 'R2', 'Lib:Neu', src).pourCutouts) === JSON.stringify(b.pourCutouts), 'Tausch der Bauform verschiebt den Sperrbereich nicht')
  const nl4 = netlist({ 'R1:1': 'A', 'R1:2': 'B', 'C9:1': 'GND', 'C9:2': 'C' }, [['R1', '10k', ''], ['C9', '100n', '']]), p4 = ecoPlan(guarded, nl4, fpLib)
  const left = applyEco(guarded, sch, nl4, p4, Object.fromEntries(p4.changes.map(c => [c.id, true])), {}, fpLib).board
  ok(!left.footprints.some(f => f.ref === 'R2') && left.pourCutouts?.length === 1 && !left.pourCutouts[0].part, 'mit R2 geht nur sein eigener Sperrbereich')
}

console.log(failed ? `\n${failed} FEHLER` : '\nECO-Abgleich: alles in Ordnung')
process.exit(failed ? 1 : 0)
