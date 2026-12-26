// Prüfpunkte und Passermarken:  npx tsx tests/testpoints.ts
import { importBoard } from '../src/core/importBoard'
import { demoKicadPcb } from '../src/core/demo'
import type { Board, Footprint, Vec2 } from '../src/core/model'
import { isFiducial } from '../src/core/model'
import { applyTestPoint, probeSide, testPointFootprint, testPointPlan, type TpPlan } from '../src/core/edit/testpoints'
import { applyFiducials, fiducialFootprint, fiducialNeed, fiducialPlan, type FidPlan } from '../src/core/edit/fiducials'
import { refillZones } from '../src/core/edit/pour'
import { runDrc } from '../src/core/drc'
import { addNet, addPour, boardOnlyRefs, flipFootprint, newPour, nextRef, placeFootprint, setPadNet, updatePour } from '../src/core/edit/edit'
import { exportDsn } from '../src/core/export/dsn'
import { autoRouteNet, buildRouteGrid } from '../src/core/edit/pathfind'
import { checkLayout } from '../src/core/edit/copper'
import { angleOff, distToLoop, distToSegment, padOutline, pointInPoly } from '../src/core/geom'
import { parseKicadFootprint, refPrefixFor } from '../src/core/library/kicadLib'
import { classify } from '../src/core/packages'
import { assemblyKind, orderCheck } from '../src/core/export/order'
import { bomLines, jlcCplCsv } from '../src/core/export/jlc'
import { assemblyPrice } from '../src/core/export/price'
import { emptyBoard } from '../src/core/schematic/toBoard'
import { emptySchematic, nextSchRef, type Netlist, type Schematic } from '../src/core/schematic/schematic'
import { applyRenumber, renumberPlan } from '../src/core/schematic/annotate'
import { applyEco, ecoPlan } from '../src/core/schematic/eco'
import { loadProject, saveProject } from '../src/core/edit/project'
import { rulesOf } from '../src/core/rules'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fpPath } from '../src/core/library/kicadLib'
import { libraryDir } from '../src/mcp/session'
import { tpLibId } from '../src/core/edit/testpoints'
import { FID_LIB_ID } from '../src/core/edit/fiducials'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const near = (a: Vec2, b: Vec2, tol = 1e-6) => Math.abs(a.x - b.x) <= tol && Math.abs(a.y - b.y) <= tol
const fill = (b: Board) => refillZones(b).board
const silkTexts = (f: Footprint) => f.texts.filter(t => /SilkS/.test(t.layer))

const demo = importBoard('Demo.kicad_pcb', new TextEncoder().encode(demoKicadPcb()))
const idx = (n: string) => demo.nets.indexOf(n)
const base = runDrc(demo)

console.log('Eingebaute Footprints und Import')
{
  const tp = testPointFootprint(1)
  ok(tp.pads.length === 1 && tp.pads[0].type === 'smd' && tp.pads[0].shape === 'circle' && tp.pads[0].size.x === 1 && tp.pads[0].size.y === 1 && tp.pads[0].layers.join() === 'F.Cu,F.Mask', 'Prüfpunkt: ein rundes SMD-Pad 1 mm auf F.Cu/F.Mask')
  ok(tp.excludeFromBom && tp.excludeFromPos && tp.lib === 'TestPoint:TestPoint_Pad_D1.0mm' && !silkTexts(tp).length, 'Prüfpunkt: nicht in BOM/CPL, Kennung TestPoint:TestPoint_Pad_D1.0mm, kein Text im Druck')
  const fd = fiducialFootprint()
  ok(fd.pads[0].num === '' && fd.pads[0].size.x === 1 && fd.pads[0].maskGrow === 0.5 && fd.pads[0].clearance === 0.6, 'Passermarke: Pad 1 mm, Lötstopp +0,5 mm, Freiraum 0,6 mm')
  ok(!fd.graphics.some(g => /SilkS/.test(g.layer)) && !silkTexts(fd).length, 'Passermarke: kein Bestückungsdruck')
  ok(classify(tp).kind === 'none' && classify(fd).kind === 'none', 'beide ohne Bauteilkörper (3D)')
  const fidText = `(footprint "Fiducial_1mm_Mask2mm" (version 20240108) (generator "pcbnew") (layer "F.Cu")
  (attr exclude_from_pos_files exclude_from_bom allow_missing_courtyard)
  (fp_text reference "REF**" (at 0 -1.95) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))
  (fp_circle (center 0 0) (end 1.25 0) (stroke (width 0.05) (type solid)) (fill none) (layer "F.CrtYd"))
  (pad "" smd circle (at 0 0) (size 1 1) (layers "F.Cu" "F.Mask") (solder_mask_margin 0.5) (clearance 0.6) (property pad_prop_fiducial_glob)))`
  const lf = parseKicadFootprint(fidText, 'Fiducial').footprint
  ok(lf.role === 'fiducial' && lf.pads[0].maskGrow === 0.5 && lf.pads[0].clearance === 0.6 && lf.lib === 'Fiducial:Fiducial_1mm_Mask2mm', 'Import: Pad-Eigenschaft Passermarke, Lötstopp-Aufweitung und Freiraum je Pad')
  ok(refPrefixFor('Fiducial') === 'FID', 'Bibliothek Fiducial → Bezeichner FID')
  const fpLevel = parseKicadFootprint(`(footprint "FpMask" (layer "F.Cu") (solder_mask_margin 0.1)
  (pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu" "F.Mask"))
  (pad "2" smd rect (at 2 0) (size 1 1) (layers "F.Cu" "F.Mask") (solder_mask_margin 0.05) (property pad_prop_testpoint)))`, 'Test').footprint
  ok(fpLevel.pads[0].maskGrow === 0.1 && fpLevel.pads[1].maskGrow === 0.05 && fpLevel.role === undefined, 'Import: Aufweitung vom Footprint, am Pad eigener Wert; ein Prüf-Pad neben einem normalen Pad macht keinen Prüfpunkt')
  const allTp = parseKicadFootprint(`(footprint "TP2" (layer "F.Cu")
  (pad "1" smd circle (at 0 0) (size 1 1) (layers "F.Cu" "F.Mask") (property pad_prop_testpoint))
  (pad "" np_thru_hole circle (at 2 0) (size 1 1) (drill 1) (layers "*.Cu" "*.Mask")))`, 'Test').footprint
  ok(allTp.role === 'test', 'Import: jedes Kupfer-Pad ist Prüf-Pad → Prüfpunkt (Bohrung ohne Kupfer zählt nicht)')
  const locFid = parseKicadFootprint(`(footprint "LocFid" (layer "F.Cu")
  (pad "" smd circle (at 0 0) (size 1 1) (layers "F.Cu" "F.Mask") (property pad_prop_fiducial_loc)))`, 'Test').footprint
  ok(locFid.role === 'fiducial', 'Import: eigener Footprint nur aus einer lokalen Passermarke → Passermarke')
  const plain = parseKicadFootprint(`(footprint "Plain" (layer "F.Cu") (pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu" "F.Mask")))`, 'Test').footprint
  ok(plain.pads[0].maskGrow === undefined && plain.pads[0].clearance === undefined && plain.role === undefined, 'Import: ohne Angaben bleibt alles wie bisher')
}

console.log('Passermarken in Stückliste, Bestückung und Preis')
{
  const lib = { ...fiducialFootprint(), excludeFromPos: false, excludeFromBom: true }
  delete lib.role
  const b = placeFootprint(demo, lib, { x: 104, y: 70 }, 0, 'FID1')
  const f = b.footprints[b.footprints.length - 1]
  ok(isFiducial(f) && assemblyKind(f) === 'none', 'Passermarke aus der Bibliothek (ohne role) wird nicht bestückt')
  ok(!jlcCplCsv(b).includes('FID1,') && !bomLines(b).some(l => l.refs.includes('FID1')), 'nicht in CPL und BOM')
  const p0 = assemblyPrice(demo, 5)!, p1 = assemblyPrice(b, 5)!
  ok(p0.joints === p1.joints && p0.parts === p1.parts, `Bestückungspreis unverändert (${p1.joints} Lötstellen, ${p1.parts} Teile)`)
  // IC mit eingebetteten lokalen Passermarken bleibt ein Bauteil
  const sig = Array.from({ length: 8 }, (_, i) => `(pad "${i + 1}" smd rect (at ${-1.75 + i * 0.5} 2) (size 0.3 1) (layers "F.Cu" "F.Paste" "F.Mask") (net 1 "A"))`).join(' ')
  const fidPads = `(pad "" smd circle (at -3 -2) (size 1 1) (layers "F.Cu" "F.Mask") (solder_mask_margin 0.5) (property pad_prop_fiducial_loc)) (pad "" smd circle (at 3 -2) (size 1 1) (layers "F.Cu" "F.Mask") (solder_mask_margin 0.5) (property pad_prop_fiducial_loc))`
  const icPcb = `(kicad_pcb (version 20221018) (generator test) (general (thickness 1.6)) (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (44 "Edge.Cuts" user))
    (net 0 "") (net 1 "A")
    (footprint "Package_QFP:Test" (layer "F.Cu") (at 15 10) (property "Reference" "U1") (property "Value" "STM32") (property "LCSC" "C8734") (attr smd) ${sig} ${fidPads})
    (gr_rect (start 0 0) (end 30 20) (stroke (width 0.1) (type default)) (fill none) (layer "Edge.Cuts")))`
  const ic = importBoard('ic.kicad_pcb', new TextEncoder().encode(icPcb))
  const u1 = ic.footprints.find(f => f.ref === 'U1')!
  ok(u1.role === undefined && !isFiducial(u1) && assemblyKind(u1) === 'smd', 'IC mit zwei lokalen Passermarken: keine Rolle, wird bestückt')
  ok(bomLines(ic).some(l => l.refs.includes('U1')) && jlcCplCsv(ic).includes('U1,'), 'IC mit lokalen Passermarken steht in BOM und CPL')
}

console.log('Bestellampel')
{
  const fp = (ref: string, x: number) => `(footprint "Resistor_SMD:R_0603_1608Metric" (layer "F.Cu") (at ${x} 10) (property "Reference" "${ref}") (property "Value" "10k") (property "LCSC" "C25804") (attr smd)
    (pad "1" smd roundrect (at -0.825 0) (size 0.8 0.95) (layers "F.Cu" "F.Paste" "F.Mask") (roundrect_rratio 0.25) (net 1 "A"))
    (pad "2" smd roundrect (at 0.825 0) (size 0.8 0.95) (layers "F.Cu" "F.Paste" "F.Mask") (roundrect_rratio 0.25) (net 2 "B")))`
  const c0201 = `(footprint "Capacitor_SMD:C_0201_0603Metric" (layer "F.Cu") (at 15 4) (property "Reference" "C1") (property "Value" "100n") (property "LCSC" "C76939") (attr smd)
    (pad "1" smd roundrect (at -0.32 0) (size 0.46 0.4) (layers "F.Cu" "F.Paste" "F.Mask") (roundrect_rratio 0.25) (net 1 "A"))
    (pad "2" smd roundrect (at 0.32 0) (size 0.46 0.4) (layers "F.Cu" "F.Paste" "F.Mask") (roundrect_rratio 0.25) (net 2 "B")))`
  const pcb = (extra: string) => `(kicad_pcb (version 20221018) (generator test) (general (thickness 1.6)) (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (44 "Edge.Cuts" user))
    (net 0 "") (net 1 "A") (net 2 "B")
    ${fp('R1', 10)} ${fp('R2', 20)} ${extra}
    (segment (start 9.175 10) (end 9.175 13) (width 0.25) (layer "F.Cu") (net 1)) (segment (start 9.175 13) (end 19.175 13) (width 0.25) (layer "F.Cu") (net 1)) (segment (start 19.175 13) (end 19.175 10) (width 0.25) (layer "F.Cu") (net 1))
    (segment (start 10.825 10) (end 10.825 7) (width 0.25) (layer "F.Cu") (net 2)) (segment (start 10.825 7) (end 20.825 7) (width 0.25) (layer "F.Cu") (net 2)) (segment (start 20.825 7) (end 20.825 10) (width 0.25) (layer "F.Cu") (net 2))
    (gr_rect (start 0 0) (end 30 20) (stroke (width 0.1) (type default)) (fill none) (layer "Edge.Cuts")))`
  const good = importBoard('gut.kicad_pcb', new TextEncoder().encode(pcb('')))
  const g = orderCheck(good)
  // Ganz grün wird die Ampel erst mit geprüften Dateien und Bestand; hier zählt: kein Fehler, keine Warnung zum Layout
  ok(!g.items.some(i => i.fix || i.level === 'stop' || i.level === 'warn'), `0603-Platine ohne Fehler und Warnung, kein Passermarken-Punkt (${g.items.map(i => i.id + ':' + i.level).join(', ')})`)
  const tiny = importBoard('klein.kicad_pcb', new TextEncoder().encode(pcb(c0201)))
  ok(fiducialNeed(tiny)[0]?.fine === false && !orderCheck(tiny).items.some(i => i.fix), '0201 (Pad-Mitten 0,64 mm) gilt nicht als Feinraster')
  const need = fiducialNeed(demo)
  ok(need.length === 1 && need[0].side === 'top' && need[0].fine && need[0].fineRefs.includes('U1') && need[0].pitch === 0.5, 'Demo: Feinraster oben (U1, 0,5 mm)')
  const fix = orderCheck(demo).items.filter(i => i.fix === 'fiducials')
  ok(fix.length === 1 && fix[0].level === 'info' && !!fix[0].refs?.includes('U1') && /0,5 mm/.test(fix[0].detail), `Demo: genau ein Hinweis mit Knopf („${fix[0]?.title}")`)
}

console.log('Messseite')
{
  ok(probeSide(demo) === 'bottom', 'Demo: Bauteile nur oben → gemessen wird unten')
  const c8 = demo.footprints.findIndex(f => f.ref === 'C8')
  ok(probeSide(flipFootprint(demo, c8)) === 'top', 'SMD-Teil unten → gemessen wird oben')
  ok(probeSide({ ...emptyBoard('x'), copperLayers: ['F.Cu'] }) === 'top', 'eine Lage → oben')
}

console.log('Prüfpunkt an +3V3')
const fp1 = testPointFootprint(1)
{
  const t0 = Date.now()
  const plan = testPointPlan(demo, idx('+3V3'), { d: 1, side: 'auto' })
  const ms = Date.now() - t0
  ok(plan.spots.length > 0 && plan.spots[0].side === 'bottom' && plan.spots[0].layer === 'B.Cu', `${plan.spots.length} Plätze, bester unten auf B.Cu (${plan.spots[0]?.text})`)
  ok(ms < 1000, `Vorschlag in ${ms} ms`)
  ok(plan.spots.filter(s => s.stub).every(s => angleOff(s.stub![0], s.stub![1]) <= 0.5), 'Stichleitungen nur 0°/45°/90°')
  const net = idx('+3V3'), vias = demo.vias.filter(v => v.net === net), pads = demo.footprints.flatMap(f => f.pads.filter(p => p.net === net && p.type !== 'np_thru'))
  const offPad = (q: Vec2, layer: string) => pads.every(p => { if (p.type !== 'thru' && !p.layers.includes(layer)) return true; const poly = padOutline(p); return !pointInPoly(q.x, q.y, poly) && distToLoop(q, poly) >= 0.5 })
  ok(plan.spots.every(s => vias.every(v => Math.hypot(v.at.x - s.at.x, v.at.y - s.at.y) >= 0.5 + v.d / 2) && offPad(s.at, s.layer)), 'kein Platz auf einem eigenen Via oder Pad')
  ok(plan.ref === 'TP1' && nextRef(demo, 'FID') === 'FID1', 'nächste Bezeichner TP1 und FID1')
  const again = testPointPlan(demo, idx('+3V3'), { d: 1, side: 'auto' })
  ok(JSON.stringify(again.spots) === JSON.stringify(plan.spots), 'zweimal gerechnet → gleiche Reihenfolge')
  const b = fill(applyTestPoint(demo, plan, fp1))
  const r = runDrc(b)
  const tp = b.footprints.find(f => f.ref === 'TP1')!
  ok(r.errors === 0 && r.warnings === base.warnings, `Regelprüfung danach: ${r.errors} Fehler, ${r.warnings} Warnungen`)
  ok(!r.airwires.some(a => a.net === idx('+3V3')), 'keine Luftlinie an +3V3')
  ok(tp.role === 'test' && tp.side === 'bottom' && tp.pads[0].net === idx('+3V3') && tp.pads[0].layers.includes('B.Cu') && assemblyKind(tp) === 'none', 'TP1 unten am Netz +3V3, wird nicht bestückt')
  ok(!bomLines(b).some(l => l.refs.includes('TP1')) && !jlcCplCsv(b).includes('TP1,'), 'nicht in BOM und CPL')
  ok(!tp.texts.some(t => t.layer === 'B.SilkS') && tp.graphics.some(g => g.layer === 'B.SilkS'), 'Bezeichner nicht im Druck, Ring im unteren Druck')
  ok(probeSide(b) === 'bottom', 'Prüfpunkt unten zählt nicht als Bauteil unten')
  const alt = applyTestPoint(demo, plan, fp1, 3).footprints.find(f => f.ref === 'TP1')!
  ok(!!plan.spots[3] && near(alt.at, plan.spots[3].at), 'Alternative 3 wird an ihrer Stelle gesetzt')
  const second = testPointPlan(b, idx('+3V3'), { d: 1 })
  ok(second.ref === 'TP2' && second.spots.length > 0 && Math.hypot(second.spots[0].at.x - tp.at.x, second.spots[0].at.y - tp.at.y) >= 0.5, `zweiter Prüfpunkt: ${second.ref}, nicht auf dem ersten`)
}

console.log('Prüfpunkt an GND, NRST, XI')
{
  const plan = testPointPlan(demo, idx('GND'), { d: 1 })
  ok(plan.spots[0]?.how === 'zone' && plan.spots[0].layer === 'B.Cu', `GND: bester Platz in der Fläche unten (${plan.spots[0]?.text})`)
  const b = fill(applyTestPoint(demo, plan, fp1))
  const r = runDrc(b)
  ok(r.errors === 0 && !r.airwires.some(a => a.net === idx('GND')), 'GND: nach dem Neufüllen angeschlossen, keine Fehler')
  const nrst = testPointPlan(demo, idx('NRST'), { d: 1, side: 'auto' })
  const s = nrst.spots[0]
  ok(!!s && (s.side === 'top' ? nrst.notes.some(n => /oben/.test(n)) : s.how === 'stub'), `NRST: Vorschlag ${s?.text}`)
  const nb = fill(applyTestPoint(demo, nrst, fp1))
  const nr = runDrc(nb)
  ok(nr.errors === 0 && nr.warnings === base.warnings && !nr.airwires.some(a => a.net === idx('NRST')), 'NRST: gesetzt ohne Fehler, angeschlossen')
  const xi = testPointPlan(demo, idx('XI'), { d: 1, side: 'bottom' })
  ok(!xi.spots.length && xi.notes.some(n => /Kein freier Platz/.test(n)), 'XI unten erzwungen: kein Platz, mit Hinweis')
  const xa = testPointPlan(demo, idx('XI'), { d: 1, side: 'auto' })
  ok(xa.spots.length > 0 && xa.side === 'top' && xa.notes.some(n => /oben/.test(n)), 'XI automatisch: weicht nach oben aus und sagt es')
  ok(testPointPlan(demo, 0).notes.some(n => /Netz/.test(n)), 'ohne Netz: Hinweis statt Vorschlag')
  // Fläche mit „Pads anschließen: gar nicht": kein Platz „in der Fläche", der Prüfpunkt bleibt trotzdem angeschlossen
  const gi = (demo.pours ?? []).findIndex(p => p.net === idx('GND') && p.layer === 'B.Cu')
  const none = fill(updatePour(demo, gi, { connect: 'none' }))
  const nPlan = testPointPlan(none, idx('GND'), { d: 1 })
  ok(gi >= 0 && nPlan.spots.length > 0 && !nPlan.spots.some(s => s.how === 'zone'), `Fläche ohne Pad-Anschluss: kein Vorschlag „in der Fläche" (bester: ${nPlan.spots[0]?.how} ${nPlan.spots[0]?.text})`)
  const n0 = runDrc(none), n1 = runDrc(fill(applyTestPoint(none, nPlan, fp1)))
  const gndAir = (r: typeof n0) => r.airwires.filter(a => a.net === idx('GND')).length
  ok(n1.errors === n0.errors && gndAir(n1) === gndAir(n0), `danach angeschlossen: ${n1.errors} Fehler wie vorher, ${gndAir(n1)} GND-Luftlinien wie vorher`)
}

console.log('Bezeichner')
{
  const sym = (ref: string) => ({ def: 'Connector:TestPoint', ref, value: 'TP', footprint: 'TestPoint:TestPoint_Pad_D1.0mm', at: { x: 10, y: 10 }, rot: 0, mirror: false, unit: 1 })
  const plan: TpPlan = { net: idx('GND'), netName: 'GND', d: 1, side: 'top', ref: 'TP2', spots: [{ at: { x: 160, y: 70 }, side: 'top', layer: 'F.Cu', how: 'track', score: 0, text: '' }], notes: [] }
  const withTp2 = { ...applyTestPoint(demo, plan, fp1), schematic: { ...emptySchematic(), symbols: [sym('TP1')] } as Schematic }
  ok(withTp2.footprints.some(f => f.ref === 'TP1') && nextRef(withTp2, 'TP') === 'TP2', 'applyTestPoint vergibt TP1 auf der leeren Demo')
  const b2 = { ...withTp2, footprints: withTp2.footprints.map(f => f.ref === 'TP1' ? { ...f, ref: 'TP2' } : f) }
  ok(nextRef(b2, 'TP') === 'TP3', 'Platine TP2 + Schaltplan TP1 → TP3')
  ok(nextRef(demo, 'R') === 'R10', 'nextRef(demo, R) = R10 nach R1…R9')
  ok(nextSchRef(emptySchematic(), 'TP', ['TP1']) === 'TP2', 'Schaltplan zählt Bauteile, die nur auf der Platine stehen')
  const only = boardOnlyRefs(applyTestPoint(demo, plan, fp1))
  ok(only.join() === 'TP1', `eingelesene Platine ohne Schaltplan: nur der Prüfpunkt ist gesperrt (${only.join()}), R1 usw. bleiben verknüpfbar`)
  // Neu nummerieren: Schaltplan-TP2 wird TP1, der Prüfpunkt TP1 (nur Platine) weicht aus
  const s: Schematic = { ...emptySchematic(), symbols: [sym('TP2')] }
  const onlyBoard = applyTestPoint(demo, plan, fp1) // TP1 nur auf der Platine
  const schFp = { ...onlyBoard.footprints[onlyBoard.footprints.length - 1], ref: 'TP2', role: undefined }
  const rb = { ...onlyBoard, footprints: [...onlyBoard.footprints, { ...schFp, at: { x: 165, y: 70 } }], schematic: s }
  const rp = renumberPlan(s)
  const area = { layer: '*', poly: [{ x: 1, y: 1 }, { x: 2, y: 1 }, { x: 2, y: 2 }] }, after = applyRenumber({ ...rb, pourCutouts: [{ ...area, part: 'TP2' }, { ...area, part: 'ANT9' }, area] }, rp)
  ok(after.pourCutouts!.map(c => c.part ?? '-').join() === 'TP1,ANT9,-', 'der Sperrbereich eines Bauteils behält seinen Besitzer')
  const refs = after.footprints.map(f => f.ref).filter(Boolean)
  ok(rp.changes.some(c => c.from === 'TP2' && c.to === 'TP1') && new Set(refs).size === refs.length, 'nach dem Nummerieren sind alle Bezeichner eindeutig')
  ok(after.schematic!.symbols[0].ref === 'TP1' && after.footprints.some(f => f.ref === 'TP3' && f.role === 'test'), 'Schaltplan-Bauteil heißt TP1, der Prüfpunkt TP3')
}

console.log('Passermarken auf der Demo')
let withFid = demo
{
  const t0 = Date.now()
  const plan = fiducialPlan(demo)
  const ms = Date.now() - t0
  const bb = demo.bbox, small = Math.min(bb.maxX - bb.minX, bb.maxY - bb.minY)
  const corner = (c: string): Vec2 => ({ x: c.startsWith('links') ? bb.minX : bb.maxX, y: c.endsWith('oben') ? bb.minY : bb.maxY })
  ok(plan.items.length === 3 && plan.items.every(i => i.side === 'top') && plan.items.some(i => i.corner === 'links oben') && plan.items.some(i => i.corner === 'rechts unten'), `drei Marken oben: ${plan.items.map(i => i.corner).join(', ')}`)
  ok(ms < 1000, `Vorschlag in ${ms} ms`)
  ok(plan.items.every(i => distToLoop(i.at, demo.outline[0]) >= 3 - 1e-6), 'jede Marke ≥ 3 mm von der Kante')
  ok(plan.items.every(i => Math.hypot(i.at.x - corner(i.corner).x, i.at.y - corner(i.corner).y) <= 12), 'jede Marke ≤ 12 mm von ihrer Ecke')
  ok(plan.items.every((a, i) => plan.items.every((b, k) => k <= i || Math.hypot(a.at.x - b.at.x, a.at.y - b.at.y) >= 0.4 * small)), 'paarweise ≥ 0,4 × kleinere Seite auseinander')
  withFid = fill(applyFiducials(demo, plan, fiducialFootprint()))
  const r = runDrc(withFid)
  const fids = withFid.footprints.filter(isFiducial)
  ok(fids.map(f => f.ref).join() === 'FID1,FID2,FID3' && fids.every(f => f.role === 'fiducial'), 'FID1 bis FID3 gesetzt')
  ok(r.errors === 0 && r.warnings === 0 && !r.violations.some(v => v.kind === 'overlap' || v.kind === 'silk'), `Regelprüfung danach: ${r.errors} Fehler, ${r.warnings} Warnungen`)
  ok(!orderCheck(withFid).items.some(i => i.fix), 'Bestellampel: Hinweis erledigt')
  const again = fiducialPlan(withFid)
  ok(!again.items.length && again.notes.some(n => /schon 3/.test(n)), `zweiter Vorschlag: „${again.notes[0]}"`)
  const json = (b: Board) => JSON.stringify(b.footprints.filter(f => f.role).map(f => ({ ref: f.ref, role: f.role, pads: f.pads.map(p => [p.clearance, p.maskGrow]) })))
  const tpb = applyTestPoint(withFid, testPointPlan(withFid, idx('+3V3')), fp1)
  ok(json(loadProject(saveProject(tpb))) === json(tpb) && json(tpb).includes('"test"') && json(tpb).includes('0.6'), 'Speichern und Laden behält Rolle, Freiraum und Lötstopp-Aufweitung')
}

console.log('Freiraum der Passermarke')
{
  // Fläche auf F.Cu über die ganze Platine hält Abstand
  const poured = addPour(demo, newPour(demo, 'F.Cu', idx('GND'), demo.outline[0]))
  const plan = fiducialPlan(poured)
  const b = fill(applyFiducials(poured, plan))
  const centres = b.footprints.filter(isFiducial).map(f => f.at)
  let worst = Infinity
  for (const z of b.zones) if (z.layer === 'F.Cu' && z.pour !== undefined) z.polys.forEach((pl, i) => { for (const loop of [pl, ...(z.holes?.[i] ?? [])]) for (const q of loop) for (const c of centres) worst = Math.min(worst, Math.hypot(q.x - c.x, q.y - c.y)) })
  ok(centres.length === 3 && worst >= 1.08, `Fläche bleibt ${worst.toFixed(2)} mm von den Marken weg (≥ 1,08)`)
  ok(centres.every(c => !b.zones.some(z => z.layer === 'F.Cu' && z.polys.some((pl, i) => pointInPoly(c.x, c.y, pl) && !(z.holes?.[i] ?? []).some(h => pointInPoly(c.x, c.y, h))))), 'keine Marke liegt in der Fläche')

  // Wegsuche und Regelprüfung auf einer kleinen Platine: zwei Pads, eine Marke dazwischen
  let s = emptyBoard('w', 30, 20)
  const A = addNet(s, 'A'); s = A.board
  const pad = { ...testPointFootprint(1) }; delete pad.role
  s = placeFootprint(s, pad, { x: 5, y: 10 }, 0, 'P1'); s = setPadNet(s, 0, 0, A.net)
  s = placeFootprint(s, pad, { x: 25, y: 10 }, 0, 'P2'); s = setPadNet(s, 1, 0, A.net)
  const fidPlan: FidPlan = { items: [{ at: { x: 15, y: 10 }, side: 'top', corner: 'Mitte' }], notes: [] }
  const sf = applyFiducials(s, fidPlan)
  const cell = (g: ReturnType<typeof buildRouteGrid>, p: Vec2) => g.blocked[0][Math.floor((p.y - g.y0) / g.pitch) * g.nx + Math.floor((p.x - g.x0) / g.pitch)]
  const probe = { x: 15.9, y: 10 }
  ok(!cell(buildRouteGrid(s, A.net, 0.25), probe) && !!cell(buildRouteGrid(sf, A.net, 0.25), probe), 'Wegsuche sperrt den Hof um die Marke (0,9 mm neben der Mitte)')
  const routed = autoRouteNet(sf, A.net, { w: 0.25, via: { d: 0.6, drill: 0.3 }, vias: false })
  const minD = Math.min(...routed.board.tracks.filter(t => t.net === A.net).map(t => distToSegment({ x: 15, y: 10 }, t.a, t.b)))
  ok(routed.routed > 0 && minD >= 1.1 + 0.125 - 0.05, `verlegte Bahn bleibt ${minD.toFixed(2)} mm von der Marken-Mitte weg`)
  const B = addNet(sf, 'B')
  const track = (dy: number) => ({ ...B.board, tracks: [...B.board.tracks, { layer: 'F.Cu', a: { x: 13, y: 10 + dy }, b: { x: 17, y: 10 + dy }, w: 0.2, net: B.net }] })
  const near8 = runDrc(track(0.8)).violations.filter(v => v.kind === 'clearance' && v.severity === 'warn' && /Passermarke/.test(v.text))
  const far = runDrc(track(1.4)).violations.filter(v => /Passermarke/.test(v.text))
  ok(near8.length === 1 && !far.length, `Regelprüfung: fremde Bahn 0,8 mm daneben wird gemeldet („${near8[0]?.text}", Regel ${rulesOf(sf).clearance} mm), bei 1,4 mm nicht`)
  // Freerouting: Sperrkreis um die Marke (Pad 1 mm + 2 × 0,6 mm = 2200 µm), nicht um Netz-Pads
  const dsn = exportDsn(sf).text, ko = dsn.split('\n').filter(l => /\(keepout/.test(l))
  ok(ko.length === 1 && ko[0].trim() === '(keepout "" (circle F.Cu 2200 15000 -10000))', `DSN: ${ko[0]?.trim()}`)
  const big = { ...sf, footprints: sf.footprints.map(f => f.ref === 'P1' ? { ...f, pads: f.pads.map(p => ({ ...p, clearance: 0.6 })) } : f) }
  ok(exportDsn(big).text.split('\n').filter(l => /\(keepout/.test(l)).length === 1, 'DSN: Netz-Pad mit eigenem Abstand bekommt keinen Sperrkreis (sperrte die eigene Bahn aus)')

  // Sperrbereich in der Ecke links oben
  const k = { layer: '*', keepout: true, poly: [{ x: 100, y: 60 }, { x: 115, y: 60 }, { x: 115, y: 75 }, { x: 100, y: 75 }] }
  const kb = { ...demo, pourCutouts: [k] }
  const kp = fiducialPlan(kb)
  ok(kp.items.length === 3 && kp.items.every(i => !pointInPoly(i.at.x, i.at.y, k.poly) && distToLoop(i.at, k.poly) >= 1), 'Marken halten Abstand zum Sperrbereich')
  const keep = (b: Board) => runDrc(b).violations.filter(v => v.kind === 'keepout')
  const kAfter = keep(fill(applyFiducials(kb, kp)))
  ok(!kAfter.some(v => /FID/.test(v.text)) && kAfter.length === keep(fill(kb)).length, `keine neue Meldung „Sperrbereich" (vorher schon ${kAfter.length} durch Bauteile der Demo)`)
  ok(keep(kb).some(v => /Flächen neu füllen/.test(v.text)) && !kAfter.some(v => /Flächen neu füllen/.test(v.text)), 'veraltete Füllung im Sperrbereich wird gemeldet und ist nach dem Füllen weg')

  // kleine Platine: zu wenig Platz
  let tiny = emptyBoard('x', 8, 8)
  const r0603 = parseKicadFootprint(`(footprint "R_0603_1608Metric" (layer "F.Cu") (attr smd)
  (fp_line (start -1.48 -0.73) (end 1.48 -0.73) (stroke (width 0.05) (type solid)) (layer "F.CrtYd")) (fp_line (start 1.48 -0.73) (end 1.48 0.73) (stroke (width 0.05) (type solid)) (layer "F.CrtYd"))
  (fp_line (start 1.48 0.73) (end -1.48 0.73) (stroke (width 0.05) (type solid)) (layer "F.CrtYd")) (fp_line (start -1.48 0.73) (end -1.48 -0.73) (stroke (width 0.05) (type solid)) (layer "F.CrtYd"))
  (pad "1" smd roundrect (at -0.825 0) (size 0.8 0.95) (layers "F.Cu" "F.Paste" "F.Mask") (roundrect_rratio 0.25))
  (pad "2" smd roundrect (at 0.825 0) (size 0.8 0.95) (layers "F.Cu" "F.Paste" "F.Mask") (roundrect_rratio 0.25)))`, 'Resistor_SMD').footprint
  tiny = placeFootprint(tiny, r0603, { x: 4, y: 4 }, 0, 'R1', '10k')
  const tp = fiducialPlan(tiny)
  ok(tp.items.length < 3 && tp.notes.some(n => /Kante|Platz/.test(n)) && tp.items.every(i => pointInPoly(i.at.x, i.at.y, tiny.outline[0])), `8 × 8 mm: ${tp.items.length} Marken, Hinweis „${tp.notes[tp.notes.length - 1]}"`)
}

console.log('ECO mit Prüfpunkt')
{
  const R = (ref: string, x: number, n1: [number, string], n2: [number, string]) => `(footprint "Resistor_SMD:R_0603_1608Metric" (layer "F.Cu") (at ${x} 10) (property "Reference" "${ref}") (property "Value" "10k") (attr smd)
  (pad "1" smd roundrect (at -0.825 0) (size 0.8 0.95) (layers "F.Cu" "F.Paste" "F.Mask") (roundrect_rratio 0.25) (net ${n1[0]} "${n1[1]}"))
  (pad "2" smd roundrect (at 0.825 0) (size 0.8 0.95) (layers "F.Cu" "F.Paste" "F.Mask") (roundrect_rratio 0.25) (net ${n2[0]} "${n2[1]}")))`
  const pcb = `(kicad_pcb (version 20221018) (generator test) (general (thickness 1.6)) (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (44 "Edge.Cuts" user))
  (net 0 "") (net 1 "A") (net 2 "Net-(R1-Pad2)") (net 3 "GND") (net 4 "X")
  ${R('R1', 10, [1, 'A'], [2, 'Net-(R1-Pad2)'])} ${R('R2', 20, [2, 'Net-(R1-Pad2)'], [3, 'GND'])} ${R('R3', 30, [3, 'GND'], [4, 'X'])}
  (segment (start 10.825 10) (end 10.825 13) (width 0.25) (layer "F.Cu") (net 2)) (segment (start 10.825 13) (end 19.175 13) (width 0.25) (layer "F.Cu") (net 2)) (segment (start 19.175 13) (end 19.175 10) (width 0.25) (layer "F.Cu") (net 2))
  (gr_rect (start 0 0) (end 40 20) (stroke (width 0.1) (type default)) (fill none) (layer "Edge.Cuts")))`
  let b = importBoard('eco.kicad_pcb', new TextEncoder().encode(pcb))
  const tpPlan: TpPlan = { net: 2, netName: 'Net-(R1-Pad2)', d: 1, side: 'top', ref: 'TP1', spots: [{ at: { x: 15, y: 13 }, side: 'top', layer: 'F.Cu', how: 'track', score: 0, text: '' }], notes: [] }
  b = applyTestPoint(b, tpPlan, fp1)
  b = applyFiducials(b, { items: [{ at: { x: 36, y: 4 }, side: 'top', corner: 'rechts oben' }], notes: [] })
  const parts: Netlist['parts'] = ['R1', 'R2', 'R3'].map(ref => ({ ref, value: '10k', footprint: 'Resistor_SMD:R_0603_1608Metric', def: 'Device:R' }))
  const nl = (pins: Record<string, string>): Netlist => ({ nets: [], wireNet: [], issues: [], parts, pinNet: new Map(Object.entries(pins)) })
  const sch = emptySchematic()
  const tpPad = (x: Board) => x.footprints.find(f => f.ref === 'TP1')!.pads[0]
  // Umbenennen: der Prüfpunkt zählt nicht mit und zieht mit
  const n1 = nl({ 'R1:1': 'A', 'R1:2': 'SIG', 'R2:1': 'SIG', 'R2:2': 'GND', 'R3:1': 'GND', 'R3:2': 'X' })
  const p1 = ecoPlan(b, n1)
  ok(p1.changes.some(c => c.kind === 'rename' && c.from === 'Net-(R1-Pad2)' && c.to === 'SIG'), 'Netz mit Prüfpunkt wird umbenannt')
  ok(!p1.changes.some(c => c.kind === 'remove'), 'TP1 und FID1 sollen nicht entfernt werden')
  const a1 = applyEco(b, sch, n1, p1, {}, {}, new Map())
  ok(a1.board.nets[tpPad(a1.board).net] === 'SIG', 'TP1 hängt danach an SIG')
  // Pads wechseln in ein vorhandenes Netz: das Kupfer samt Prüfpunkt wandert mit
  const n2 = nl({ 'R1:1': 'A', 'R1:2': 'X', 'R2:1': 'X', 'R2:2': 'GND', 'R3:1': 'GND', 'R3:2': 'X' })
  const p2 = ecoPlan(b, n2)
  const pc = p2.changes.find(c => c.kind === 'pads')
  ok(pc?.kind === 'pads' && pc.copper === 'follows', `Pad-Wechsel: Kupfer ${pc?.kind === 'pads' ? pc.copper : '–'}`)
  const a2 = applyEco(b, sch, n2, p2, {}, {}, new Map()).board
  const X = a2.nets.indexOf('X')
  const r1 = a2.footprints.find(f => f.ref === 'R1')!, r2 = a2.footprints.find(f => f.ref === 'R2')!
  ok(a2.tracks.every(t => t.net === X) && r1.pads[1].net === X && r2.pads[0].net === X && tpPad(a2).net === X, 'Bahn, R1.2, R2.1 und TP1 tragen X')
  ok(!checkLayout(a2, 0.15).clashes.some(c => c.short), 'kein Kurzschluss')
}

console.log('Footprints aus der Bibliothek')
{
  const file = (id: string) => join(libraryDir(), fpPath(id.split(':')[0], id.split(':')[1]))
  if (!existsSync(file(tpLibId(1))) || !existsSync(file(FID_LIB_ID))) console.log('  (Bauteilbibliothek nicht gefunden – übersprungen)')
  else {
    const read = (id: string) => parseKicadFootprint(readFileSync(file(id), 'utf8'), id.split(':')[0]).footprint
    const libTp = read(tpLibId(1)), libFid = read(FID_LIB_ID)
    ok(libFid.role === 'fiducial' && libFid.pads[0].clearance === 0.6 && libFid.pads[0].maskGrow === 0.5, 'Passermarke der Bibliothek: Rolle, Freiraum und Aufweitung erkannt')
    const b1 = fill(applyTestPoint(demo, testPointPlan(demo, idx('+3V3')), libTp))
    const t1 = b1.footprints.find(f => f.ref === 'TP1')!
    const r1 = runDrc(b1)
    ok(r1.errors === 0 && r1.warnings === 0 && !t1.texts.some(t => /SilkS/.test(t.layer)) && t1.texts.filter(t => t.text === 'TP1').length === 1, `Prüfpunkt der Bibliothek: ${r1.errors} Fehler, ${r1.warnings} Warnungen, Bezeichner einmal auf der Fab-Lage`)
    const b2 = fill(applyFiducials(demo, fiducialPlan(demo), libFid))
    const r2 = runDrc(b2)
    ok(r2.errors === 0 && r2.warnings === 0 && b2.footprints.filter(isFiducial).every(f => !f.texts.some(t => /SilkS/.test(t.layer)) && assemblyKind(f) === 'none') && !jlcCplCsv(b2).includes('FID'), `Passermarken der Bibliothek: ${r2.errors} Fehler, ${r2.warnings} Warnungen, nicht in der CPL`)
  }
}

console.log('Sperrbereich für Bauteile')
{
  // Streifen quer über die besten Plätze gesperrt: Kein vorgeschlagener Platz ragt mit seinem Hof hinein (die Regelprüfung meldete ihn sonst)
  const net = idx('GND'), free = testPointPlan(demo, net), at = free.spots[0].at, poly = [[-3, 0.9], [3, 0.9], [3, 2.5], [-3, 2.5]].map(([x, y]) => ({ x: at.x + x, y: at.y + y }))
  const b: Board = { ...demo, pourCutouts: [...demo.pourCutouts ?? [], { layer: '*', poly, keepout: true, bans: ['part'] }] }
  const bad = (p: TpPlan, n: number) => runDrc(applyTestPoint(b, p, null, n)).violations.filter(v => v.kind === 'keepout' && v.refs?.includes(p.ref)).length
  const plan = testPointPlan(b, net)
  ok(bad(free, 0) === 1 && plan.spots.length > 0 && plan.spots.every((_, n) => !bad(plan, n)), `${plan.spots.length} Plätze, keiner ragt in den Sperrbereich; ohne Rücksicht darauf wäre es ein Fehler`)
}

console.log(failed ? `\n${failed} FEHLER` : '\nPrüfpunkte und Passermarken: alles in Ordnung')
process.exit(failed ? 1 : 0)
