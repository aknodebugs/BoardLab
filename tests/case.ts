// Gehäuse-Studio: Maße, Dome/Bohrungen, Öffnungen, Kollisionen, geschlossene Körper, Export (3MF/STL), Speichern.
//   npx tsx tests/case.ts
import { unzipSync, strFromU8 } from 'fflate'
import { importBoard } from '../src/core/importBoard'
import { demoKicadPcb } from '../src/core/demo'
import type { Board } from '../src/core/model'
import { loadManifold } from '../src/core/case/manifold'
import { buildCase, toMesh, type CaseBuild } from '../src/core/case/build'
import { checkCase, closedMesh, overhangs } from '../src/core/case/checks'
import { defaultCase, normalizeCase, type CaseSettings } from '../src/core/case/types'
import { export3mf, exportStl } from '../src/core/case/export'
import { caseBom } from '../src/core/case/bom'
import { buildTestPiece } from '../src/core/case/testPiece'
import { meshHits } from '../src/core/case/collide'
import { computeCase } from '../src/core/case/studio'
import { INSERTS } from '../src/core/case/tables'
import { saveProject, loadProject } from '../src/core/edit/project'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const near = (a: number, b: number, tol = 0.02) => Math.abs(a - b) <= tol
const w = await loadManifold()
const demo = () => importBoard('demo.kicad_pcb', new TextEncoder().encode(demoKicadPcb()))
const build = (b: Board, s: Partial<CaseSettings> = {}) => buildCase(w, b, { ...defaultCase(), ...s })
/** Würfel um Punkt p mit Kantenlänge a: Volumen der Überschneidung mit dem Körper */
const filled = (m: CaseBuild['solids']['base'], p: [number, number, number], a = 0.2) => w.Manifold.cube([a, a, a], true).translate(p).intersect(m).volume()

console.log('Demo-Platine: Maße und Höhen')
const board = demo()
const bb = board.bbox, W = bb.maxX - bb.minX, H = bb.maxY - bb.minY
const s0 = defaultCase()
/** ohne Schrift: Volumen und Druckbarkeit des Deckels lassen sich dann einzeln prüfen */
const plainLid = { labels: { ...s0.labels, on: false } }
const b0 = await build(board, plainLid)
{
  const L = b0.derived.levels
  ok(b0.size.w >= W + 2 * (s0.clearance + s0.wall) - 0.01 && b0.size.d >= H + 2 * (s0.clearance + s0.wall) - 0.01, `außen ${b0.size.w.toFixed(1)} × ${b0.size.d.toFixed(1)} ≥ Platine ${W} × ${H} + 2 × (Spiel + Wand)`)
  ok(near(b0.size.h, L.zTop - L.z0), `Höhe ${b0.size.h.toFixed(1)} = Deckel außen − Unterkante`)
  ok(L.lidInner >= L.topParts + s0.airTop - 1e-6, `Deckel innen ${L.lidInner} ≥ höchstes Bauteil ${L.topParts} (${L.tallest}) + Luft ${s0.airTop}`)
  ok(L.floorTop <= -L.T - s0.airBottom + 1e-6, `Boden innen ${L.floorTop.toFixed(2)} ≤ Platinenunterseite − Luft`)
  ok(near(L.zTop - L.lidInner, s0.top) && near(L.floorTop - L.z0, s0.floor), 'Deckel- und Bodenstärke wie eingestellt')
  ok(near(s0.wall / 0.45, Math.round(s0.wall / 0.45), 1e-6), `Wand ${s0.wall} mm = ganzes Vielfaches der Linienbreite 0,45 mm`)
}

console.log('Dome und Aufnahmebohrungen')
{
  const d = b0.derived
  ok(b0.domes.length === 4, `4 Dome an den Befestigungslöchern (${b0.domes.length})`)
  const ins = d.mount.insert!
  ok(ins.id === 'ck-m3x5.7' && ins.hole === 4.0 && ins.length === 5.7, 'M3-Loch → Einsatz M3 × 5,7 mit Bohrung Ø 4,0 mm (Herstellerangabe)')
  const dm = b0.domes[0], T = d.levels.T
  ok(near(dm.depth, 5.7 + 1.0), `Bohrtiefe ${dm.depth} = Einsatzlänge + 1 mm Tasche`)
  ok(filled(b0.solids.base, [dm.at.x, dm.at.y, -T - 1]) === 0, 'Bohrung im Dom ist offen')
  ok(filled(b0.solids.base, [dm.at.x, dm.at.y, -T - dm.depth + 0.15]) === 0, 'Tasche unter dem Einsatz ist offen')
  ok(filled(b0.solids.base, [dm.at.x, dm.at.y, -T - dm.depth - 0.4]) > 0, 'unter der Bohrung bleibt Boden stehen')
  ok(filled(b0.solids.base, [dm.at.x + ins.hole / 2 + 1, dm.at.y, -T - 1]) > 0, 'Domwand um die Bohrung ist Material')
  ok(filled(b0.solids.base, [dm.at.x + ins.hole / 2 + 0.25, dm.at.y, -T - 0.08], 0.1) === 0 && filled(b0.solids.base, [dm.at.x + ins.hole / 2 + 0.25, dm.at.y, -T - 0.9], 0.1) > 0, 'Fase an der Bohrungskante (oben offen, tiefer Material)')
  ok(dm.r - ins.hole / 2 >= ins.minWall, `Domwand ${(dm.r - ins.hole / 2).toFixed(2)} ≥ Mindestwand ${ins.minWall}`)
  ok(INSERTS.every(i => i.hole > 0 && i.length > 0 && i.origin.note.length > 10), 'Einsatz-Tabelle: jeder Eintrag mit Herkunft')
  const chk = checkCase(b0, board)
  ok(chk.some(c => c.id === 'screw' && /M3 × 6/.test(c.detail)), 'Schraubenvorschlag M3 × 6 (Platine 1,6 + Einsatz 5,7 − 0,5 → Normlänge)')
  ok(chk.filter(c => c.id === 'hole').every(c => c.level === 'ok'), 'Platinenlöcher Ø 3,2 passen zu M3')
  // Loch zu klein für die Schraube
  const small = demo()
  for (const f of small.footprints) for (const p of f.pads) if (/MountingHole/.test(f.lib) && p.drill) p.drill = { d: 2.5 }
  const bs = await build(small)
  ok(bs.derived.mount.thread === 'M2' && bs.derived.mount.insert!.thread === 'M2', 'Loch Ø 2,5 → M2-Einsatz')
  const bt = await build(board, { mount: 'tapping' })
  ok(near(bt.derived.mount.hole, 2.4) && filled(bt.solids.base, [bt.domes[0].at.x, bt.domes[0].at.y, -1.6 - 1]) === 0, 'gewindeformend: Kernloch 2,4 mm (0,8 × d)')
}

console.log('Öffnungen')
{
  const d = b0.derived
  const usb = d.openings.find(o => o.ref === 'J1')!
  ok(!!usb && usb.kind === 'side' && usb.what === 'usb', 'USB-C an der Kante bekommt eine Seitenöffnung')
  const box = d.boxes.find(x => x.ref === 'J1')!
  // durch die Wand hindurch frei: Punkte entlang der Öffnungsrichtung
  let free = true
  for (let t = 0; t < 12; t += 0.25) { const p: [number, number, number] = [usb.c.x + usb.n!.x * t, usb.c.y + usb.n!.y * t, (box.z0 + box.z1) / 2]; if (filled(b0.solids.base, p, 0.1) > 0 || filled(b0.solids.lid, p, 0.1) > 0) free = false }
  ok(free, 'Weg des Steckers durch die Wand ist frei')
  ok(usb.width! >= 2 * box.hl + 2 * usb.clearance - 0.01 || usb.width! >= 2 * box.hw + 2 * usb.clearance - 0.01, `Öffnung ${usb.width!.toFixed(2)} mm breiter als Stecker + Spiel`)
  ok(usb.z0 <= box.z0 - usb.clearance + 1e-6 && usb.z1 >= box.z1 + usb.clearance - 1e-6, 'Öffnung höher als Stecker + Spiel')
  ok(d.openings.some(o => o.ref === 'D1' && o.what === 'led') && d.openings.some(o => o.ref === 'SW1' && o.what === 'switch'), 'LED und Taster bekommen Deckelöffnungen')
  ok(b0.parts.some(p => p.id === 'cap:SW1'), 'Taster: Tastenkappe als eigenes Teil')
  const led = d.openings.find(o => o.ref === 'D1')!
  ok(filled(b0.solids.lid, [led.c.x, led.c.y, d.levels.zTop - 0.5]) === 0, 'Lichtloch über D1 ist offen')
  const bp = await build(board, { ...plainLid, openings: { D1: { mode: 'pipe' } } })
  const pipe = bp.parts.find(p => p.id === 'pipe:D1')
  ok(!!pipe && closedMesh(pipe.mesh), 'Lichtleiter für D1 als eigener geschlossener Körper')
  // Drucklage: Kragen sitzt oben am Schaft – Unterseite 45°, kein frei hängender Ring; Hinweis passt zur Lage
  const cap = bp.parts.find(p => p.id === 'cap:SW1')!
  for (const p of [pipe!, cap]) {
    const oh = overhangs(p)
    ok(oh.bridge + oh.slope < 0.5 && !/Kragen aufs Bett/.test(p.printNote), `${p.name} (${p.print}): frei hängend ${oh.bridge.toFixed(1)} + ${oh.slope.toFixed(1)} mm² – ${p.printNote}`)
  }
  ok(checkCase(bp, board).filter(x => x.id === 'print').every(x => x.level === 'ok'), 'Druckbarkeit mit Lichtleiter und Tastenkappe ok')
  // kleiner freier Ring (Kragen ohne Schräge) an einem Zusatzteil wird gemeldet
  const ringM = w.Manifold.cylinder(6, 1.35, 1.35, 32).add(w.Manifold.cylinder(0.8, 2.55, 2.55, 32).translate([0, 0, 4]))
  const ring = { ...pipe!, id: 'pipe:TEST', name: 'Ring', mesh: toMesh(ringM), volume: ringM.volume() }
  ok(checkCase({ ...bp, parts: [...bp.parts, ring] }, board).some(x => x.id === 'print' && x.level === 'warn' && /Ring/.test(x.detail)), 'freier Ring (≈ 15 mm²) an einem Lichtleiter → Warnung')
  // abschaltbar und an das Bauteil gebunden
  const off = await build(board, { openings: { J1: { on: false, label: 'Ladebuchse' } } })
  ok(off.derived.openings.find(o => o.ref === 'J1')!.on === false && off.derived.openings.find(o => o.ref === 'J1')!.label === 'Ladebuchse', 'Öffnung abschaltbar, Beschriftung editierbar')
  const cOff = checkCase(off, board)
  ok(cOff.some(c => c.id === 'open' && c.level === 'warn' && c.refs?.includes('J1')), 'ohne Öffnung meldet die Prüfung den Stecker an der Kante')
  // Platine geändert: Bauteil verschoben, Öffnung folgt, eigene Einstellung bleibt
  const moved = demo()
  const j1 = moved.footprints.find(f => f.ref === 'J1')!
  const dy = -4
  j1.at = { x: j1.at.x, y: j1.at.y + dy }; for (const p of j1.pads) p.at = { x: p.at.x, y: p.at.y + dy }
  const bm = await build(moved, { openings: { J1: { label: 'Ladebuchse' } } })
  const um = bm.derived.openings.find(o => o.ref === 'J1')!
  ok(near(um.c.y, usb.c.y - dy, 0.01) && um.label === 'Ladebuchse', 'Öffnung folgt dem verschobenen Stecker, Beschriftung bleibt')
}

console.log('Prüfungen')
{
  const c = checkCase(b0, board)
  ok(c.filter(x => x.id === 'solid').every(x => x.level === 'ok'), 'alle Teile gültig und geschlossen')
  ok(b0.parts.every(p => closedMesh(p.mesh) && p.status === 'NoError'), 'Netze geschlossen (jede Kante zweimal, gegenläufig)')
  ok(c.filter(x => x.id === 'clear').every(x => x.level === 'ok'), 'keine Kollision Bauteile ↔ Gehäuse: ' + c.filter(x => x.id === 'clear').map(x => x.detail).join(' | '))
  ok(c.find(x => x.id === 'pcbfit')?.level === 'ok', 'Platine passt in die Schale')
  ok(c.find(x => x.id === 'hold')?.level === 'ok', 'Platine wird gehalten')
  ok(c.filter(x => x.id === 'wall').every(x => x.level === 'ok'), 'Wandstärken über Minimum')
  ok(c.filter(x => x.id === 'print').every(x => x.level === 'ok'), 'Druckbarkeit ohne Stützen: ' + c.filter(x => x.id === 'print').map(x => x.detail).join(' | '))
  const thin = await build(board, { wall: 0.9 })
  ok(checkCase(thin, board).some(x => x.id === 'wall' && x.level === 'error'), 'zu dünne Wand wird gemeldet')
  // Deckelsäulen: Einsatzbohrung (Einsatzlänge + Tasche ab der Trennung) darf ohne Platinendome nicht durch den Boden gehen
  for (const mount of ['insert', 'none'] as const) {
    const bm = await build(board, { mount, feet: { on: false, inset: 6 } })
    const L = bm.derived.levels, li = bm.derived.lidInsert, col = bm.columns[0]
    const bottom = L.split - li.length - 1.0
    const cf = checkCase(bm, board).find(x => x.id === 'colfloor')
    ok(bottom - L.z0 >= 0.8 - 1e-6 && filled(bm.solids.base, [col.at.x, col.at.y, L.z0 + 0.4], 0.3) > 0 && cf?.level === 'ok', `Befestigung ${mount}: unter der Einsatzbohrung der Deckelsäule bleiben ${(bottom - L.z0).toFixed(2)} mm Boden (≥ 0,8), Prüfung: ${cf?.detail}`)
  }
  // Spiel 0 an Steckeröffnungen ist erlaubt; zu kleine Öffnung (negatives Spiel) wird gegen den Wanddurchgang gemeldet
  const c0 = checkCase(await build(board, { openingClearance: 0 }), board).filter(x => x.id === 'open')
  ok(c0.length > 0 && c0.every(x => x.level === 'ok'), 'Steckeröffnungen mit Spiel 0: ok – ' + c0.map(x => x.detail).join(' | '))
  const cNeg = checkCase(await build(board, { openings: { J1: { clearance: -0.3 } } }), board).filter(x => x.id === 'open')
  ok(cNeg.some(x => x.level === 'error' && x.refs?.includes('J1')) && cNeg.filter(x => !x.refs?.includes('J1')).every(x => x.level === 'ok'), 'Öffnung kleiner als der Stecker an der Wand → Fehler nur für J1')
  // Lüfterkörper (Bautiefe) innen gegen Platine und Bauteile; außen aufgesetzt: kein Innenkörper
  const fIn = await build(board, { fan: { on: true, size: 40, face: 'back', u: 0, v: 0 } })
  const fcIn = checkCase(fIn, board).find(x => x.id === 'fan')
  ok(!!fIn.solids.fan && fcIn?.level === 'error' && /Platine/.test(fcIn.detail), `Lüfter 40 mm hinten in Platinenhöhe: ${fcIn?.detail}`)
  const fOut = await build(board, { fan: { on: true, size: 40, face: 'top', u: 0, v: 0, mount: 'outside' } })
  const fcOut = checkCase(fOut, board).find(x => x.id === 'fan')
  const fBig = checkCase(await build(board, { fan: { on: true, size: 40, face: 'back', u: 0, v: 0, mount: 'outside' } }), board).find(x => x.id === 'fan')
  ok(fBig?.level === 'error' && /hinaus/.test(fBig.detail), `Lüfter 40 mm außen auf 23 mm hoher Rückwand: ${fBig?.detail}`)
  ok(!fOut.solids.fan && fcOut?.level === 'ok' && /außen/.test(fcOut.detail), `Lüfter außen aufgesetzt: ${fcOut?.detail}`)
  // manifold.minGap: Überschneidung zählt als Abstand 0 bzw. wird über das Schnittvolumen erkannt
  const a = w.Manifold.cube(2, true), bx = w.Manifold.cube(1, true)
  ok(a.intersect(bx).volume() > 0.9, 'Schnittvolumen erkennt eingebettete Körper')
}

console.log('Varianten: Schnappdeckel, Beschriftung, Merkmale, nicht-rechteckige Platine')
{
  const sn = await build(board, { lid: 'snap' })
  ok(sn.columns.length === 0 && sn.parts.every(p => closedMesh(p.mesh)), 'Schnappdeckel: ohne Säulen, Körper geschlossen')
  ok(checkCase(sn, board).filter(x => x.id === 'clear').every(x => x.level === 'ok'), 'Schnappdeckel: keine Kollision')
  ok(sn.size.w < b0.size.w, `Schnappdeckel kleiner (${sn.size.w.toFixed(1)} < ${b0.size.w.toFixed(1)} mm), da ohne Ecksäulen`)
  const tx = await build(board, { ...plainLid, texts: [{ id: 't1', text: 'BoardLab', face: 'top', u: 0, v: 0, size: 6, rot: 0, depth: 0.6, mode: 'engraved', separate: true }] })
  const lidV = b0.parts.find(p => p.id === 'lid')!.volume, lidT = tx.parts.find(p => p.id === 'lid')!.volume
  ok(lidT < lidV - 1, `vertiefte Schrift nimmt Material weg (${(lidV - lidT).toFixed(1)} mm³)`)
  const inl = tx.parts.find(p => p.id === 'text:t1')
  ok(!!inl && near(inl.volume, lidV - lidT, 0.5), 'Einlage für Mehrfarbdruck füllt die Vertiefung')
  const all = await build(board, { feet: { on: true, inset: 6 }, tabs: { on: true, width: 14, hole: 4.5 }, din: { on: true }, ventsOn: true, vents: [{ id: 'v', face: 'top', u: 0, v: 0, n: 5, w: 1.6, l: 14, pitch: 3.6, along: 'u' }], fan: { on: true, size: 30, face: 'back', u: 0, v: 0 }, openings: { J5: { strain: true } } })
  ok(all.parts.every(p => closedMesh(p.mesh) && p.status === 'NoError'), 'mit Füßen, Laschen, Hutschienen-Clip, Schlitzen, Lüfter, Zugentlastung: alle Körper geschlossen')
  ok(all.parts.some(p => p.id === 'din') && all.solids.base.boundingBox().min[0] < b0.solids.base.boundingBox().min[0] - 5, 'Hutschienen-Clip als Teil, Laschen stehen seitlich über')
  const noFeet = await build(board, { feet: { on: false, inset: 6 } })
  const dv = noFeet.parts[0].volume - b0.parts[0].volume, expect = 4 * Math.PI * (7.9 / 2 + 0.25) ** 2 * 0.6
  ok(near(dv, expect, expect * 0.05), `4 Fußmulden Ø 8,4 × 0,6 mm im Boden (${dv.toFixed(0)} ≈ ${expect.toFixed(0)} mm³)`)
  ok(caseBom(all).some(l => /Gummifuß/.test(l.name)) && caseBom(all).some(l => /Kabelbinder/.test(l.name)), 'Stückliste: Füße und Kabelbinder')
  ok(b0.ventSuggest.length > 0, 'Lüftungsschlitze werden über den Leistungsbauteilen vorgeschlagen')
  {
    // an der Wand liegt die hintere Kante oben: Abluft hinten, Zuluft vorn, beide mittig zum heißen Bauteil
    const w = await build(board, { tabs: { ...s0.tabs, on: true } }), v = w.ventSuggest, L = w.derived.levels
    ok(v.map(x => x.face).sort().join() === 'back,front' && v.every(x => x.n >= 1), 'Wandmontage: Schlitze vorn und hinten statt im Deckel')
    ok(v.every(x => { const z = w.faces[x.face].o[2] + x.v, half = ((x.n - 1) * x.pitch + x.w) / 2; return z - half > L.floorTop && z + half < L.lidInner && !(z - half < L.split && z + half > L.split) }), 'Schlitze liegen zwischen Boden und Deckel und nicht auf der Trennfuge')
    const back = v.find(x => x.face === 'back')!, front = v.find(x => x.face === 'front')!
    ok(near(w.faces.back.o[0] - back.u, w.faces.front.o[0] + front.u, 1e-6), 'Zu- und Abluft stehen einander gegenüber')
    ok((await build(board, { heat: { ...s0.heat, lage: 'tisch' }, tabs: { ...s0.tabs, on: true } })).ventSuggest.some(x => x.face === 'top'), 'eingetragene Aufstellung geht den Laschen vor')
    // so flach, dass unter der Trennfuge kein Platz für Schlitze in der Seite ist
    const flat = await build(board, { airBottom: 0.5 }), side = flat.derived.levels.split - flat.derived.levels.floorTop > 8
    ok(flat.ventSuggest.length === 2 && flat.ventSuggest.some(x => x.face !== 'top' && (side || x.face === 'bottom')), `Zuluft gibt es immer: ${flat.ventSuggest.map(x => x.face).join(' und ')}`)
  }
  ok(normalizeCase({ ...s0, heat: { ...s0.heat, lage: 'schiene' } }).heat.lage === 'schiene' && !('lage' in normalizeCase({ ...s0, heat: { ...s0.heat, lage: 'kopf' as never } }).heat), 'Aufstellung bleibt gespeichert, Unbekanntes fällt weg')
  // runde Platine
  const round = importBoard('r.kicad_pcb', new TextEncoder().encode(`(kicad_pcb (version 20221018) (generator test) (general (thickness 1.6)) (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (44 "Edge.Cuts" user))
  (net 0 "")
  (footprint "MountingHole:MountingHole_3.2mm_M3" (layer "F.Cu") (at 30 18) (property "Reference" "H1") (property "Value" "M3") (attr through_hole)
    (pad "" np_thru_hole circle (at 0 0) (size 3.2 3.2) (drill 3.2) (layers "*.Cu" "*.Mask")))
  (footprint "MountingHole:MountingHole_3.2mm_M3" (layer "F.Cu") (at 30 42) (property "Reference" "H2") (property "Value" "M3") (attr through_hole)
    (pad "" np_thru_hole circle (at 0 0) (size 3.2 3.2) (drill 3.2) (layers "*.Cu" "*.Mask")))
  (gr_circle (center 30 30) (end 50 30) (stroke (width 0.1) (type default)) (fill none) (layer "Edge.Cuts")))`))
  const br = await build(round)
  ok(br.parts.every(p => closedMesh(p.mesh)) && checkCase(br, round).find(x => x.id === 'pcbfit')?.level === 'ok', 'runde Platine: Schale folgt dem Umriss, Platine passt')
  ok(near(br.size.w, br.size.d, 0.5), `runde Platine: Gehäuse rund (${br.size.w.toFixed(1)} × ${br.size.d.toFixed(1)})`)
}

console.log('Passform: Wand, Säulen, Schrift, Taschen, Auflagen')
{
  const b = await build(board), D = b.derived, usb = D.openings.find(o => o.what === 'usb')!, wallW = b.faces.right.o[0] - b.faces.left.o[0]
  ok(near(wallW, W + 2 * (s0.clearance + s0.wall), 0.05), `Wand liegt dicht an der Platine (${wallW.toFixed(2)} mm), die Säulen stehen davor`)
  ok(usb.recess! > 0 && usb.recess! < 3.5 && !!usb.pocket && usb.recess! - usb.pocket.depth <= 0.95, `USB-Buchse ${usb.recess} mm hinter der Außenwand, mit Tasche bleiben ${(usb.recess! - usb.pocket!.depth).toFixed(2)} mm`)
  ok(b.columns.every(c => D.openings.filter(o => o.on && o.kind === 'side').every(o => { const x = c.at.x - o.c.x, y = c.at.y - o.c.y; return x * o.n!.x + y * o.n!.y < 0 || Math.abs(x * o.t!.x + y * o.t!.y) > o.width! / 2 + c.r })), 'keine Säule vor einem Stecker')
  const marks = D.openings.flatMap(o => o.marks ?? [])
  ok(usb.marks?.[0].text === 'USB-C' && marks.every(m => m.ok), `Schrift: ${marks.map(m => m.text).join(', ')}`)
  const lidOf = (x: CaseBuild) => x.parts.find(p => p.id === 'lid')!
  ok(lidOf(b).volume < lidOf(b0).volume - 20 && b.parts.every(p => closedMesh(p.mesh)), 'Schrift ist im Deckel vertieft, Körper geschlossen')
  const inlay = await build(board, { labels: { ...s0.labels, separate: true } })
  ok(near(inlay.parts.find(p => p.id === 'labels')!.volume, lidOf(b0).volume - lidOf(b).volume, 1), 'Schrift als Einlage füllt die Vertiefung')
  const own = await build(board, { openings: { [usb.key]: { label: 'LADEN' }, SW1: { text: false } } })
  ok(own.derived.openings.find(o => o.key === usb.key)!.marks?.[0].text === 'LADEN' && !own.derived.openings.find(o => o.key === 'SW1')!.marks, 'eigene Schrift gilt, einzelne Schrift lässt sich abschalten')
  const huge = await build(board, { openings: { SW1: { label: 'EINE SEHR LANGE BESCHRIFTUNG DIE NIRGENDS PASST' } } })
  ok(huge.derived.openings.find(o => o.key === 'SW1')!.marks?.[0].ok === false && huge.notes.some(n => /Kein freier Platz/.test(n)), 'Schrift ohne Platz wird gemeldet, nicht still weggelassen')
  // Platine ohne Bohrungen: Rippen tragen sie von unten, Gegenstücke halten sie oben
  const bare = { ...board, footprints: board.footprints.filter(f => f.ref && !/^H\d*$/.test(f.ref) && !/MountingHole/.test(f.lib)) }
  const r = await build(bare), pcb = w.CrossSection.square([W, H]).translate([r.derived.outline.reduce((m, p) => Math.min(m, p.x), 1e9), r.derived.outline.reduce((m, p) => Math.min(m, p.y), 1e9)])
  const T = r.derived.levels.T, at = (z0: number, z1: number, m: CaseBuild['solids']['base']) => pcb.offset(-0.6, 'Miter').extrude(z1 - z0).translate([0, 0, z0]).intersect(m).volume()
  ok(r.domes.length === 0 && at(-T - 0.2, -T, r.solids.base) > 1 && at(0.2, 0.4, r.solids.lid) > 1 && at(-T + 0.01, -0.01, r.solids.base) < 1e-3, 'ohne Befestigungslöcher: Auflage unten und Halter oben')
  ok(checkCase(r, bare).filter(c => c.id === 'clear').every(c => c.level === 'ok'), 'Auflagen treffen kein Bauteil')
  // Schraubenloch unter anderem Namen zählt, Zapfenloch unter einer Buchse nicht
  const h0 = board.footprints.find(f => /MountingHole/.test(f.lib))!, j = board.footprints.find(f => f.ref === usb.ref)!
  const ring = Array.from({ length: 24 }, (_, i) => ({ x: j.at.x + 1.6 * Math.cos(i * Math.PI / 12), y: j.at.y + 1.6 * Math.sin(i * Math.PI / 12) }))
  const odd = await build({ ...bare, footprints: [...bare.footprints, { ...h0, ref: 'SCREW1', lib: 'x:screw', value: 'M3' }], outline: [...bare.outline, ring] })
  ok(odd.derived.holes.length === 1 && odd.derived.holes[0].ref === 'SCREW1', `„SCREW1" ist ein Befestigungsloch, das Zapfenloch nicht (${odd.derived.holes.map(h => h.key).join(', ')})`)
  // vor dieser Fassung gespeicherte Gehäuse behalten Kontur, Kanten und glatten Deckel
  const { shape: _a, edge: _b, pockets: _c, rest: _d, labels: _e, ...older } = s0, old = normalizeCase(older)
  ok(old.shape === 'contour' && old.edge === 0 && !old.pockets && !old.rest && !old.labels.on, 'ältere gespeicherte Gehäuse behalten ihre Form')
  ok(normalizeCase(JSON.parse(JSON.stringify({ ...s0, shape: 'rect' }))).shape === 'rect' && normalizeCase(s0).labels.on, 'neue Einstellungen überstehen das Speichern')
  const v = b.ventSuggest.find(x => x.face === 'top')!, vx = b.faces.top.o[0] + v.u, vy = b.faces.top.o[1] + v.v
  ok(D.openings.filter(o => o.on && o.kind === 'top').every(o => Math.abs(o.c.x - vx) > v.l / 2 || Math.abs(o.c.y - vy) > ((v.n - 1) * v.pitch + v.w) / 2), 'Schlitzvorschlag lässt Öffnungen frei')
}

console.log('Kollision fremder Körper (STEP-Netz)')
{
  const usb = b0.derived.boxes.find(x => x.ref === 'J1')!
  const cube = w.Manifold.cube([3, 3, 3], true).translate([usb.c.x, usb.c.y, 1]).getMesh()
  const hits = meshHits(Float32Array.from(cube.vertProperties), Uint32Array.from(cube.triVerts), b0.derived.boxes, { outline: b0.derived.outline, T: 1.6 })
  ok(hits.some(h => h.ref === 'J1'), 'Würfel im USB-Stecker → Kollision J1')
  const far = w.Manifold.cube([3, 3, 3], true).translate([0, 0, 80]).getMesh()
  ok(meshHits(Float32Array.from(far.vertProperties), Uint32Array.from(far.triVerts), b0.derived.boxes).length === 0, 'Würfel weit weg → keine Kollision')
  // Anbauteil vereinigen
  const add = w.Manifold.cube([20, 10, 5]).translate([-10, -5, 0]).getMesh()
  const ba = await buildCase(w, board, { ...defaultCase(), addons: [{ id: 'a', key: 'k', name: 'Adapter', face: 'bottom', u: 0, v: 0, rot: 0, merge: true }] }, { addons: [{ key: 'k', position: Float32Array.from(add.vertProperties), index: Uint32Array.from(add.triVerts) }] })
  ok(near(ba.parts[0].volume - b0.parts[0].volume, 1000, 30), `Anbauteil unter dem Boden mit der Unterschale vereinigt (+${(ba.parts[0].volume - b0.parts[0].volume).toFixed(0)} mm³)`)
}

console.log('Export')
{
  const z = unzipSync(export3mf(b0.parts, 'Demo'))
  ok(!!z['3D/3dmodel.model'] && !!z['[Content_Types].xml'] && !!z['_rels/.rels'], '3MF enthält Modell, Content-Types und Beziehungen')
  const xml = strFromU8(z['3D/3dmodel.model'])
  const objs = [...xml.matchAll(/<object id="(\d+)"[^>]*name="([^"]*)"/g)]
  ok(objs.length === b0.parts.length && b0.parts.every(p => xml.includes(`name="${p.name}"`)), `3MF: ${objs.length} Objekte mit Namen`)
  const nTri = (xml.match(/<triangle /g) ?? []).length, nVert = (xml.match(/<vertex /g) ?? []).length
  ok(nTri === b0.parts.reduce((a, p) => a + p.mesh.index.length / 3, 0) && nVert === b0.parts.reduce((a, p) => a + p.mesh.position.length / 3, 0), `3MF: ${nTri} Dreiecke, ${nVert} Punkte wie die Teile`)
  ok(/displaycolor="#[0-9A-F]{8}"/.test(xml) && /unit="millimeter"/.test(xml), '3MF: Farben und Millimeter')
  const zs = [...xml.matchAll(/z="(-?[\d.]+)"/g)].map(m => +m[1])
  ok(Math.min(...zs) >= 0, '3MF: alle Teile liegen auf der Druckplatte (z ≥ 0)')
  const items = [...xml.matchAll(/<item [^>]*transform="([^"]+)"/g)].map(m => m[1].split(' ').map(Number))
  ok(items.length === b0.parts.length && items.every(t => t[9] > 0 && t[10] > 0 && t[9] < 256 && t[10] < 256), '3MF: Teile auf der 256-mm-Platte verteilt')
  const stl = exportStl(b0.parts[1])
  ok(stl.length === 84 + 50 * b0.parts[1].mesh.index.length / 3, 'STL: binär, Größe passt zur Dreieckszahl')
  const tx = await build(board, { ...plainLid, texts: [{ id: 't1', text: 'A', face: 'top', u: 0, v: 0, size: 6, rot: 0, depth: 0.6, mode: 'engraved', separate: true }] })
  const xt = strFromU8(unzipSync(export3mf(tx.parts, 'T'))['3D/3dmodel.model'])
  ok(/<components>/.test(xt), '3MF: Schrift-Einlage als Bauteil im Deckel-Objekt (Mehrfarbdruck)')
  const tp = buildTestPiece(w, board, defaultCase())
  ok(closedMesh(tp.part.mesh) && tp.part.status === 'NoError' && /Ø 4 mm/.test(tp.info), 'Passstück: geschlossen, mit Einsatzbohrung – ' + tp.info)
  const bom = caseBom(b0)
  ok(bom.some(l => /Gewindeeinsatz/.test(l.name) && l.qty === 8) && bom.some(l => /M3 × 6/.test(l.name)) && bom.some(l => /M3 × 8/.test(l.name)), 'Stückliste: 8 Einsätze, Schrauben für Platine und Deckel')
}

console.log('Speichern und Laden')
{
  const b = demo()
  b.case = { ...defaultCase(), wall: 2.7, openings: { J1: { label: 'Laden' } } }
  const back = loadProject(saveProject(b))
  ok(back.case?.wall === 2.7 && back.case.openings.J1.label === 'Laden', 'Gehäuse-Einstellungen werden im Projekt gespeichert')
  const old = loadProject(saveProject(demo()))
  ok(old.case === undefined && normalizeCase(old.case).wall === defaultCase().wall, 'altes Projekt ohne Gehäuse lädt, Startwerte greifen')
  const broken = normalizeCase({ wall: 'x', clearance: -3, openings: [], vents: 7, lid: 'kaputt' })
  ok(broken.wall === defaultCase().wall && broken.clearance === 0 && Array.isArray(broken.vents) && broken.lid === 'screw', 'unvollständige/kaputte Einstellungen werden aufgefüllt')
  const r = await computeCase(b)
  ok(r.parts.length >= 2 && r.checks.length > 5 && r.ms < 20000, `komplette Rechnung in ${r.ms} ms`)
}

console.log(failed ? `\n${failed} FEHLER` : '\nalle Gehäuse-Tests bestanden')
process.exit(failed ? 1 : 0)
