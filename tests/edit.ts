// Layout-Editor-Kern prüfen:  npx tsx tests/edit.ts [echte Platinen ...]
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { importBoard } from '../src/core/importBoard'
import { demoKicadPcb } from '../src/core/demo'
import { checkLayout } from '../src/core/edit/copper'
import { refillZones } from '../src/core/edit/pour'
import { addCutout, addPour, flipFootprint, insertOutlinePoint, moveItems, moveOutlinePoint, newPour, outlineAt, picksInRect, pourAt, rectOutline, removeCutout, removeOutlinePoint, removePour, roundedOutline, setOutline, updatePour, addNet, nextRef, placeFootprint, setPadNet, addTracks, addVia, corner45, moveFootprint, pickAt, removeItems, rotateFootprint, snapAt, trackRun, usualWidth, adoptNet, freeNetName, isFreeNet, mergeNet } from '../src/core/edit/edit'
import { runDrc } from '../src/core/drc'
import { loadProject, saveProject } from '../src/core/edit/project'
import { fabBlockers } from '../src/core/export/gerber'
import { textStrokes } from '../src/core/export/strokeFont'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const near = (a: number, b: number, e = 1e-6) => Math.abs(a - b) < e

const fpText = (ref: string, x: number, n1: string, n2: string, nets: string[]) => `  (footprint "R:R" (layer "F.Cu") (at ${x} 10)
    (fp_text reference "${ref}" (at 0 -1.2) (layer "F.SilkS") (effects (font (size 0.8 0.8) (thickness 0.12))))
    (pad "1" smd rect (at -1 0) (size 0.8 0.9) (layers "F.Cu" "F.Mask") (net ${nets.indexOf(n1)} "${n1}"))
    (pad "2" smd rect (at 1 0) (size 0.8 0.9) (layers "F.Cu" "F.Mask") (net ${nets.indexOf(n2)} "${n2}")))`
const NETS = ['', 'A', 'B', 'C']
const miniText = `(kicad_pcb (version 20221018) (generator test)
  (general (thickness 1.6))
  (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (37 "F.SilkS" user) (39 "F.Mask" user) (44 "Edge.Cuts" user))
${NETS.map((n, i) => `  (net ${i} "${n}")`).join('\n')}
${fpText('R1', 10, 'A', 'B', NETS)}
${fpText('R2', 20, 'B', 'C', NETS)}
  (segment (start 11 10) (end 15 10) (width 0.25) (layer "F.Cu") (net 2))
  (segment (start 15 10) (end 19 10) (width 0.25) (layer "F.Cu") (net 2))
  (gr_rect (start 5 5) (end 25 15) (stroke (width 0.1) (type solid)) (fill none) (layer "Edge.Cuts"))
)`
const demo = importBoard('Mini.kicad_pcb', new TextEncoder().encode(miniText))
console.log('Testplatine (2 Widerstände, 1 Verbindung)')
const base = checkLayout(demo)
ok(demo.footprints.length === 2 && demo.tracks.length === 2, 'Testplatine eingelesen')
ok(base.airwires.length === 0 && base.clashes.length === 0, 'vollständig verbunden, keine Abstandsfunde')
const big = checkLayout(importBoard('Demo.kicad_pcb', new TextEncoder().encode(demoKicadPcb())))
console.log(`  (Demo-Platine zum Vergleich: ${big.airwires.length} Luftlinien, ${big.clashes.length} Funde in ${big.ms} ms – sie ist bewusst nur grob verdrahtet)`)
// Leiterbahn löschen → genau dieses Netz wird offen
const ti = demo.tracks.findIndex(t => t.net && !t.m)
const cut = removeItems(demo, [{ k: 'track', i: ti }])
const afterCut = checkLayout(cut)
ok(cut.tracks.length === demo.tracks.length - 1 && demo.tracks.length > cut.tracks.length, 'Löschen entfernt genau eine Leiterbahn, Original bleibt')
ok(afterCut.airwires.length === 1 && afterCut.airwires[0].net === 2, 'nach dem Löschen genau eine Luftlinie im Netz B')
// wieder einsetzen → Zustand wie vorher
const again = checkLayout(addTracks(cut, [demo.tracks[ti]]))
ok(again.airwires.length === base.airwires.length, 'Leiterbahn wieder eingesetzt → Luftlinien wie vorher')

// Bauteil verschieben und drehen
const fi = demo.footprints.findIndex(f => f.pads.length >= 2 && f.pads.some(p => p.net))
const f0 = demo.footprints[fi]
const moved = moveFootprint(demo, fi, { x: 3, y: -2 })
ok(near(moved.footprints[fi].at.x, f0.at.x + 3) && near(moved.footprints[fi].pads[0].at.y, f0.pads[0].at.y - 2), 'Verschieben nimmt Pads mit')
ok(checkLayout(moved).airwires.length === 1, 'verschobenes Bauteil reißt die Verbindung auf')
let r = demo; for (let k = 0; k < 4; k++) r = rotateFootprint(r, fi, 90)
ok(r.footprints[fi].pads.every((p, k) => near(p.at.x, f0.pads[k].at.x, 1e-9) && near(p.at.y, f0.pads[k].at.y, 1e-9)), 'viermal 90° drehen ergibt die Ausgangslage')
const r90 = rotateFootprint(demo, fi, 90).footprints[fi]
ok(r90.pads.every((p, k) => near(Math.hypot(p.at.x - f0.at.x, p.at.y - f0.at.y), Math.hypot(f0.pads[k].at.x - f0.at.x, f0.pads[k].at.y - f0.at.y))), 'Drehen hält den Abstand der Pads zum Bauteilmittelpunkt')

// Kurzschluss erkennen: Leiterbahn quer über fremde Netze
const pads = demo.footprints.flatMap(f => f.pads.filter(p => p.net && p.layers.includes('F.Cu')))
const pa = pads[0], pb = pads[pads.length - 1]
const bad = addTracks(demo, [{ layer: 'F.Cu', a: pa.at, b: pb.at, w: 0.3, net: pa.net }])
const badCheck = checkLayout(bad)
ok(badCheck.clashes.some(c => c.short), 'Leiterbahn auf fremdes Pad wird als Kurzschluss gemeldet')
ok(fabBlockers(bad).some(m => /Kurzschluss/.test(m)), 'Kurzschluss sperrt den Fertigungsexport')
ok(!fabBlockers(demo).some(m => /Kurzschluss/.test(m)), 'unveränderte Platine wird nicht gesperrt')

// Via mit Abstand
const v = addVia(demo, { at: { x: pa.at.x, y: pa.at.y }, d: 0.6, drill: 0.3, net: pb.net })
ok(checkLayout(v).clashes.some(c => c.short && /Via/.test(c.what)), 'Via auf fremdem Pad wird gemeldet')

// Hilfsfunktionen
const c1 = corner45({ x: 0, y: 0 }, { x: 5, y: 2 }, true), c2 = corner45({ x: 0, y: 0 }, { x: 5, y: 2 }, false)
ok(near(c1.x, 2) && near(c1.y, 2) && near(c2.x, 3) && near(c2.y, 0), '45°-Führung: Knick richtig')
ok(usualWidth(demo, demo.tracks[ti].net) > 0, 'übliche Leiterbahnbreite gefunden')
const vis = new Set(demo.copperLayers)
const mid = { x: (demo.tracks[ti].a.x + demo.tracks[ti].b.x) / 2, y: (demo.tracks[ti].a.y + demo.tracks[ti].b.y) / 2 }
const pk = pickAt(demo, mid, 0.1, vis, demo.tracks[ti].layer)
ok(pk?.k === 'track' || pk?.k === 'via', 'Klick auf Leiterbahnmitte trifft Kupfer')
ok(snapAt(demo, { x: pa.at.x + 0.05, y: pa.at.y }, 0.3, vis)?.kind === 'pad', 'Fang auf Pad-Mitte')
ok(trackRun(demo, ti).length === 2, 'Leiterbahnzug umfasst beide Teilstücke')

// Bauteil aus der Bibliothek platzieren und verdrahten
{
  const lib = importBoard('Lib.kicad_pcb', new TextEncoder().encode(miniText)).footprints[0]
  const src = moveFootprint({ ...demo, footprints: [lib] }, 0, { x: -lib.at.x, y: -lib.at.y }).footprints[0] // im Ursprung wie in der Bibliothek
  const ref = nextRef(demo, 'R')
  const placed = placeFootprint(demo, src, { x: 15, y: 13 }, 90, ref, 'R_Test')
  const nf = placed.footprints[2]
  ok(ref === 'R3' && nf.ref === 'R3' && placed.footprints.length === 3 && demo.footprints.length === 2, 'neues Bauteil bekommt den nächsten freien Bezeichner')
  ok(nf.pads.every(p => p.net === 0) && near(nf.at.x, 15) && near(nf.at.y, 13) && near(nf.pads[0].at.x, 15) && near(Math.abs(nf.pads[0].at.y - 13), 1), 'gesetzt und um 90° gedreht, Pads ohne Netz')
  ok(nf.texts.some(t => t.text === 'R3') || !src.texts.length, 'Bezeichner im Bestückungsdruck')
  const n = addNet(placed, 'TEST')
  ok(n.net === placed.nets.length && addNet(n.board, 'test').net === n.net, 'Netz anlegen; gleicher Name ergibt dasselbe Netz')
  const wired = setPadNet(setPadNet(n.board, 2, 0, 2), 2, 1, n.net)
  ok(wired.footprints[2].pads[0].net === 2 && checkLayout(wired).airwires.some(a => a.net === 2), 'Pad dem Netz B zugewiesen → offene Verbindung erscheint')
  const routed = addTracks(wired, [{ layer: 'F.Cu', a: wired.footprints[2].pads[0].at, b: { x: 15, y: 10 }, w: 0.25, net: 2 }])
  ok(checkLayout(routed).airwires.length === 0, 'mit Leiterbahn angeschlossen → alles verbunden')
  ok(snapAt(placed, nf.pads[0].at, 0.2, vis, 2, true)?.pad?.[0] === 2 && !snapAt(placed, nf.pads[0].at, 0.2, vis, 2), 'freies Pad ist beim Verlegen ein Ziel')
}

// Projektdatei
const withStep = { ...moved, stepData: { a: new Uint8Array([1, 2, 250, 0, 7]) } }
const back = loadProject('﻿' + saveProject(withStep))
ok(back.edited === true && back.tracks.length === moved.tracks.length && near(back.footprints[fi].at.x, f0.at.x + 3), 'Projektdatei: Speichern und Laden erhält die Änderung')
ok(back.stepData!.a instanceof Uint8Array && back.stepData!.a[2] === 250, 'Projektdatei: Binärdaten bleiben erhalten')
ok(importBoard('x.boardlab', new TextEncoder().encode(saveProject(moved))).footprints.length === moved.footprints.length, 'Projektdatei wird am Inhalt erkannt')

// Kupferflächen neu füllen: Massefläche der Demo mit veralteter Füllung (volles Rechteck wie der Umriss)
{
  const d0 = importBoard('Demo.kicad_pcb', new TextEncoder().encode(demoKicadPcb()))
  const d = { ...d0, zones: d0.zones.map(z => z.pour !== undefined ? { ...z, polys: [d0.pours![z.pour].outline], holes: undefined } : z) }
  const zoneShorts = (b: typeof d) => checkLayout(b).clashes.filter(c => c.short && /Kupferfläche/.test(c.what)).length
  const r = refillZones(d)
  console.log(`Neufüllen (Demo): ${r.pours} Fläche(n) in ${r.ms} ms, Kurzschlüsse mit der Fläche ${zoneShorts(d)} → ${zoneShorts(r.board)}`)
  ok((d.pours?.length ?? 0) === 1, 'Umriss und Regeln der Fläche eingelesen')
  ok(zoneShorts(d) > 0 && zoneShorts(r.board) === 0, 'nach dem Füllen berührt die Fläche kein fremdes Netz mehr')
  ok(checkLayout(r.board, d.pours![0].clearance - 0.005).clashes.filter(c => /Kupferfläche/.test(c.what)).length === 0, 'Regelabstand der Fläche eingehalten')
  const gnd = d.pours![0].net
  ok(r.board.zones.some(z => z.net === gnd && z.polys.length > 0 && (z.holes?.[0]?.length ?? 0) > 5), 'Füllung hat Aussparungen und gehört zum Netz der Fläche')
  ok(checkLayout(r.board).airwires.filter(a => a.net === gnd).length <= checkLayout(d).airwires.filter(a => a.net === gnd).length, 'Masseanschlüsse bleiben über Wärmefallen verbunden')
  const again = refillZones(r.board)
  ok(JSON.stringify(again.board.zones) === JSON.stringify(r.board.zones), 'erneutes Füllen ändert nichts mehr')
}

// Rahmenauswahl, gemeinsames Verschieben, Seitenwechsel, Umriss, eigene Kupferflächen
{
  const all = new Set(['F.Cu', 'B.Cu'])
  const box = picksInRect(demo, { x: 8, y: 8 }, { x: 16, y: 12 }, all)
  ok(box.some(p => p.k === 'fp' && demo.footprints[p.i].ref === 'R1') && !box.some(p => p.k === 'fp' && demo.footprints[p.i].ref === 'R2') && box.filter(p => p.k === 'track').length === 1, 'Rahmen wählt nur, was ganz darin liegt (R1 und eine Leiterbahn)')
  ok(picksInRect(demo, { x: 0, y: 0 }, { x: 30, y: 20 }, new Set(['B.Cu'])).every(p => p.k !== 'track'), 'Leiterbahnen ausgeblendeter Lagen werden nicht mitgewählt')
  // (Dehnen ohne 45°-Knick, d. h. „beliebige Winkel" – der Knick wird in tests/clean.ts geprüft)
  // eine Leiterbahn schieben: die Nachbarin hängt am gemeinsamen Endpunkt und wird mitgezogen
  const mv = moveItems(demo, [{ k: 'track', i: 1 }], { x: 0, y: 1 }, true)
  ok(near(mv.tracks[1].a.y, 11) && near(mv.tracks[0].b.y, 11) && near(mv.tracks[0].a.y, 10), 'geschobene Leiterbahn zieht die angrenzende am gemeinsamen Punkt mit')
  ok(near(mv.tracks[1].b.y, demo.tracks[1].b.y) && near(mv.tracks[1].b.x, demo.tracks[1].b.x) && checkLayout(mv).airwires.length === checkLayout(demo).airwires.length, 'das Ende auf dem Pad bleibt dort – die Verbindung lässt sich nicht wegschieben')
  const r1 = demo.footprints.findIndex(f => f.ref === 'R1'), mf = moveItems(demo, [{ k: 'fp', i: r1 }], { x: -1, y: 2 }, true)
  ok(near(mf.tracks[0].a.x, demo.tracks[0].a.x - 1) && near(mf.tracks[0].a.y, demo.tracks[0].a.y + 2) && near(mf.tracks[0].b.x, demo.tracks[0].b.x) && checkLayout(mf).airwires.length === checkLayout(demo).airwires.length, 'verschobenes Bauteil nimmt die Leiterbahnenden auf seinen Pads mit')
  const withVia = addVia(demo, { at: { x: 15, y: 10 }, d: 0.6, drill: 0.3, net: 2 })
  const mvv = moveItems(withVia, [{ k: 'via', i: 0 }], { x: 0, y: -1 }, true)
  ok(near(mvv.vias[0].at.y, 9) && near(mvv.tracks[0].b.y, 9) && near(mvv.tracks[1].a.y, 9) && checkLayout(mvv).airwires.length === 0, 'verschobenes Via nimmt beide Leiterbahnenden mit, Netz bleibt verbunden')
  const group = moveItems(demo, picksInRect(demo, { x: 0, y: 0 }, { x: 30, y: 20 }, all), { x: 2, y: 3 })
  ok(checkLayout(group).airwires.length === 0 && near(group.footprints[0].at.x, demo.footprints[0].at.x + 2), 'alles zusammen verschoben bleibt verbunden')
  // Seitenwechsel
  const fl = flipFootprint(demo, 0), f = demo.footprints[0], g = fl.footprints[0]
  ok(g.side === 'bottom' && g.pads.every(p => p.layers.includes('B.Cu') && !p.layers.includes('F.Cu') && p.layers.includes('B.Mask')), 'Seitenwechsel: Pads liegen auf der Unterseite')
  ok(near(g.pads[0].at.x, 2 * f.at.x - f.pads[0].at.x) && near(g.pads[0].at.y, f.pads[0].at.y) && g.pads[0].net === f.pads[0].net, 'Seitenwechsel spiegelt die Pads um die Bauteilmitte, Netze bleiben')
  ok(g.texts.every(t => t.layer !== 'F.SilkS') && g.graphics.every(x => !x.layer.startsWith('F.')), 'Beschriftung und Grafik wandern mit auf die Unterseite')
  // Schrift: Jeder Strich liegt danach gespiegelt an der Bauteilmitte, auch bei links- und rechtsbündigem Text
  const words = (['left', 'center', 'right'] as const).flatMap(justify => [0, 90, 30].map(rot => ({ layer: 'F.SilkS', text: 'R13', at: { x: f.at.x + 1, y: f.at.y + 2 }, rot, size: 1, thickness: 0.15, mirror: false, justify, vAlign: 'bottom' as const })))
  const lettered = { ...demo, footprints: [{ ...f, texts: words }, ...demo.footprints.slice(1)] }, ink = (t: (typeof words)[number]) => textStrokes(t).lines.flat()
  ok(flipFootprint(lettered, 0).footprints[0].texts.every((t, k) => { const a = ink(words[k]), c = ink(t as (typeof words)[number]); return a.length === c.length && a.every((p, i) => near(c[i].x, 2 * f.at.x - p.x) && near(c[i].y, p.y)) }), 'Seitenwechsel spiegelt jeden Strich der Schrift, gleich wie sie ausgerichtet ist')
  const back2 = flipFootprint(fl, 0).footprints[0]
  ok(back2.side === 'top' && back2.pads.every((p, k) => near(p.at.x, f.pads[k].at.x) && near(p.local.x, f.pads[k].local.x) && p.layers.includes('F.Cu')), 'zweimal wechseln ergibt die Ausgangslage')
  ok(checkLayout(fl).airwires.length === 1, 'nach dem Seitenwechsel ist die Verbindung auf der Oberseite offen')
  // Umriss
  const o1 = setOutline(demo, rectOutline(0, 0, 40, 25))
  ok(near(o1.bbox.maxX, 40) && near(o1.bbox.maxY, 25) && o1.outline[0].length === 4, 'Rechteck-Umriss setzt Kontur und Abmessungen')
  const o2 = insertOutlinePoint(o1, 0, { x: 20, y: -5 })
  ok(o2.outline[0].length === 5 && near(o2.bbox.minY, -5), 'Ecke einfügen erweitert die Kontur')
  const o3 = moveOutlinePoint(o2, 1, { x: 20, y: 0 })
  ok(near(o3.bbox.minY, 0) && removeOutlinePoint(o3, 1).outline[0].length === 4, 'Ecke verschieben und entfernen')
  ok(removeOutlinePoint(setOutline(demo, [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 0, y: 5 }]), 0).outline[0].length === 3, 'ein Dreieck verliert keine Ecke mehr')
  ok(outlineAt(o1, { x: 0.1, y: 0.1 }, 0.5)?.edge === false && outlineAt(o1, { x: 20, y: 0.1 }, 0.5)?.edge === true && outlineAt(o1, { x: 20, y: 10 }, 0.5) === null, 'Ecke und Kante werden unterschieden')
  const rr = roundedOutline(0, 0, 40, 25, 3)
  ok(rr.length > 16 && rr.every(p => p.x > -1e-9 && p.x < 40 + 1e-9 && p.y > -1e-9 && p.y < 25 + 1e-9), 'abgerundetes Rechteck bleibt in seinen Abmessungen')
  const cu = addCutout(o1, rectOutline(30, 15, 4, 4))
  ok(cu.outline.length === 2 && removeCutout(cu, 1).outline.length === 1 && removeCutout(cu, 0) === cu, 'Ausschnitt anlegen und entfernen, Außenkontur bleibt')
  // eigene Kupferfläche: Netz C über die ganze Oberseite
  const p0 = addPour(demo, newPour(demo, 'F.Cu', 3, rectOutline(5, 5, 20, 10)))
  const filled = refillZones(p0)
  const z = filled.board.zones.filter(x => x.pour === 0)
  ok(filled.pours === 1 && z.length > 0 && z.every(x => x.net === 3 && x.layer === 'F.Cu'), 'gezeichnete Fläche wird gefüllt und gehört zu ihrem Netz')
  const lay = checkLayout(filled.board)
  ok(lay.clashes.filter(c => c.short).length === 0, 'die neue Fläche schließt kein fremdes Netz kurz')
  ok(pourAt(filled.board, { x: 15, y: 13 }, all) === 0 && pourAt(filled.board, { x: 50, y: 50 }, all) === -1, 'Fläche lässt sich an ihrem Umriss anklicken')
  const two = addPour(filled.board, { ...newPour(demo, 'B.Cu', 1, rectOutline(5, 5, 20, 10)), removeIslands: false })
  const f2 = refillZones(two).board
  const gone = removePour(f2, 0)
  ok(gone.pours!.length === 1 && gone.zones.every(x => x.pour === undefined || x.pour === 0) && gone.zones.some(x => x.layer === 'B.Cu') && !gone.zones.some(x => x.layer === 'F.Cu'), 'Fläche löschen nimmt ihre Füllung mit und zählt die übrigen neu')
  ok(removePour(gone, 0).pours === undefined && updatePour(f2, 1, { clearance: 0.5 }).pours![1].clearance === 0.5, 'letzte Fläche löschen, Vorgaben ändern')
  const saved = loadProject(saveProject(f2))
  ok(saved.pours?.length === 2 && saved.outline[0].length === f2.outline[0].length, 'Flächen und Umriss stehen in der Projektdatei')
}

console.log('Frei gezogene Leiterbahnen (ohne Netz begonnen)')
{
  // R1: A–B bei x 9/11, R2: B–C bei x 19/21; Bahn B von 11 bis 19
  const n1 = freeNetName(demo)
  ok(n1 === 'Frei-1', `erster freier Name: ${n1}`)
  const a = addNet(demo, n1), F = a.net
  let b = addTracks(a.board, [{ layer: 'F.Cu', a: { x: 12, y: 13 }, b: { x: 16, y: 13 }, w: 0.25, net: F }, { layer: 'F.Cu', a: { x: 16, y: 13 }, b: { x: 18, y: 13 }, w: 0.25, net: F }])
  ok(isFreeNet(b, F) && !isFreeNet(b, 1), 'Frei-1 gilt als frei gezogen, A nicht')
  ok(freeNetName(b) === 'Frei-2', 'belegter Name wird nicht doppelt vergeben')
  ok(freeNetName(a.board) === 'Frei-1', 'ungenutzter Name wird wiederverwendet')
  const m = mergeNet(b, F, 3)
  ok(m.tracks.filter(t => t.net === 3).length === 2 && !m.tracks.some(t => t.net === F), 'Zug geht im Netz C auf')
  ok(m.nets.length === b.nets.length, 'Netzliste bleibt stabil (Name bleibt ungenutzt stehen)')
  ok(freeNetName(m) === 'Frei-1', 'nach dem Aufgehen ist Frei-1 wieder frei')
  // Kurzschluss mit fremdem Netz wird erkannt: frei gezogene Bahn quer über die Bahn B
  b = addTracks(b, [{ layer: 'F.Cu', a: { x: 14, y: 8 }, b: { x: 14, y: 12 }, w: 0.25, net: F }])
  const shorts = runDrc(b).violations.filter(v => v.kind === 'short')
  ok(shorts.some(v => v.text.includes('Frei-1')), `Regelprüfung meldet Kurzschluss Frei-1 ↔ B (${shorts.length})`)
  // netzlose Altbahnen übernehmen ein Netz über gemeinsame Endpunkte
  const z = addTracks(demo, [{ layer: 'F.Cu', a: { x: 6, y: 6 }, b: { x: 8, y: 6 }, w: 0.2, net: 0 }, { layer: 'F.Cu', a: { x: 8, y: 6 }, b: { x: 8, y: 8 }, w: 0.2, net: 0 }, { layer: 'F.Cu', a: { x: 20, y: 6 }, b: { x: 22, y: 6 }, w: 0.2, net: 0 }])
  const ad = adoptNet(z, { x: 6, y: 6 }, 'F.Cu', 1)
  ok(ad.tracks.filter(t => t.net === 1 && t.w === 0.2).length === 2 && ad.tracks.some(t => t.net === 0), 'adoptNet: nur der verbundene Zug bekommt das Netz')
}

for (const file of process.argv.slice(2)) {
  console.log(basename(file))
  const b = importBoard(basename(file), new Uint8Array(readFileSync(file)))
  const c = checkLayout(b)
  const shorts = c.clashes.filter(x => x.short)
  console.log(`  ${b.tracks.length} Leiterbahnen, ${b.vias.length} Vias, ${b.footprints.reduce((n, f) => n + f.pads.length, 0)} Pads, ${b.zones.length} Flächen → ${c.airwires.length} Luftlinien in ${c.openNets} Netzen, ${shorts.length} Kurzschluss-Funde, ${c.clashes.length - shorts.length} Abstände < 0,15 mm, ${c.ms} ms`)
  for (const a of c.airwires.slice(0, 6)) console.log(`    offen: ${b.nets[a.net]}  (${a.a.x.toFixed(2)}, ${a.a.y.toFixed(2)}) → (${a.b.x.toFixed(2)}, ${a.b.y.toFixed(2)})`)
  for (const s of c.clashes.slice(0, 6)) console.log(`    ${s.short ? 'KURZ' : 'eng '} ${s.gap.toFixed(3)} mm  ${s.layer}  ${s.what}  @ (${s.at.x.toFixed(2)}, ${s.at.y.toFixed(2)})`)
}
console.log(failed ? `\n${failed} FEHLER` : '\nalle Prüfungen bestanden')
process.exit(failed ? 1 : 0)
