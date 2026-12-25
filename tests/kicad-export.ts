// KiCad-Platine schreiben, Rundlauf lesen → schreiben → lesen:  npx tsx tests/kicad-export.ts
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { importKicadPcb } from '../src/core/kicad/importPcb'
import { exportKicadPcb, exportKicadReport } from '../src/core/kicad/exportPcb'
import { parseSExpr } from '../src/core/sexpr'
import { keyhole } from '../src/core/geom'
import { demoKicadPcb } from '../src/core/demo'
import { flipFootprint, rotateFootprint, moveFootprint, setOutline, addCutout, rectOutline } from '../src/core/edit/edit'
import { rulesOf } from '../src/core/rules'
import type { Board, Vec2 } from '../src/core/model'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const TOL = 1e-4
const near = (a: number, b: number) => Math.abs(a - b) <= TOL
const nearP = (a: Vec2, b: Vec2) => near(a.x, b.x) && near(a.y, b.y)
const angle = (a: number, b: number) => { const d = (((a - b) % 360) + 540) % 360 - 180; return Math.abs(d) <= TOL }
const bboxOf = (pts: Vec2[]) => pts.reduce((b, p) => ({ minX: Math.min(b.minX, p.x), minY: Math.min(b.minY, p.y), maxX: Math.max(b.maxX, p.x), maxY: Math.max(b.maxY, p.y) }), { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity })
/** erste Abweichung einer Liste oder '' */
function firstBad<T>(a: T[], b: T[], same: (x: T, y: T) => boolean, label: (x: T, i: number) => string): string {
  if (a.length !== b.length) return `Anzahl ${a.length} ≠ ${b.length}`
  for (let i = 0; i < a.length; i++) if (!same(a[i], b[i])) return label(a[i], i)
  return ''
}

function roundTrip(title: string, a: Board) {
  console.log(title)
  const text = exportKicadPcb(a)
  ok(/^\(kicad_pcb \(version/.test(text), 'beginnt mit „(kicad_pcb (version"')
  let parsedOk = false
  try { const r = parseSExpr(text); parsedOk = r.length === 1 && Array.isArray(r[0]) && r[0][0] === 'kicad_pcb' } catch { parsedOk = false }
  ok(parsedOk, 'Ausgabe lässt sich als S-Ausdruck lesen (genau ein Wurzelelement)')
  const open = (text.match(/\(/g) ?? []).length - (text.match(/\)/g) ?? []).length
  ok(open === 0 || /\\"/.test(text), `Klammern ausgeglichen (${open})`)
  const b = importKicadPcb(text, a.name)
  const net = (bd: Board, i: number) => bd.nets[i] ?? ''

  ok(JSON.stringify(a.copperLayers) === JSON.stringify(b.copperLayers), `Kupferlagen gleich (${b.copperLayers.join(', ')})`)
  ok(a.copperLayers.every(l => near(a.copperThickness[l], b.copperThickness[l])), 'Kupferdicken gleich')
  ok(near(a.thickness, b.thickness), `Platinendicke gleich (${b.thickness} mm)`)
  ok(JSON.stringify(a.nets.slice(1)) === JSON.stringify(b.nets.slice(1)), `Netznamen gleich (${b.nets.length - 1})`)
  // nennt die Platine keine, schreibt BoardLab die, mit der es selbst rechnet
  ok((a.maskExpansion ?? 0.05) === b.maskExpansion, `Lötstopp-Aufweitung gleich (${b.maskExpansion} mm)`)

  // Bauteile
  let bad = firstBad(a.footprints, b.footprints, (x, y) => x.ref === y.ref && x.value === y.value && x.lib === y.lib && nearP(x.at, y.at) && angle(x.rot, y.rot) && x.side === y.side,
    (x, i) => `${x.ref || '#' + i}: ${JSON.stringify({ ref: b.footprints[i].ref, at: b.footprints[i].at, rot: b.footprints[i].rot, side: b.footprints[i].side })}`)
  ok(!bad, `Bauteile: Anzahl, Bezeichner, Werte, Lage, Drehung, Seite gleich (${b.footprints.length})${bad ? ' – ' + bad : ''}`)
  bad = firstBad(a.footprints, b.footprints, (x, y) => x.dnp === y.dnp && x.excludeFromBom === y.excludeFromBom && x.excludeFromPos === y.excludeFromPos && x.tht === y.tht && (x.role ?? '') === (y.role ?? '')
    && Object.entries(x.props).every(([k, v]) => y.props[k] === v), (x) => x.ref)
  ok(!bad, `Bauteil-Merkmale und Felder (LCSC/MPN/…) gleich${bad ? ' – ' + bad : ''}`)
  const padsA = a.footprints.flatMap(f => f.pads.map(p => ({ f: f.ref, p }))), padsB = b.footprints.flatMap(f => f.pads.map(p => ({ f: f.ref, p })))
  bad = firstBad(padsA, padsB, (x, y) => x.p.num === y.p.num && net(a, x.p.net) === net(b, y.p.net) && nearP(x.p.at, y.p.at) && nearP(x.p.local, y.p.local) && angle(x.p.rot, y.p.rot)
    && nearP(x.p.size, y.p.size) && x.p.shape === y.p.shape && x.p.type === y.p.type && near(x.p.drill?.d ?? 0, y.p.drill?.d ?? 0) && near(x.p.drill?.w ?? x.p.drill?.d ?? 0, y.p.drill?.w ?? y.p.drill?.d ?? 0)
    && JSON.stringify([...x.p.layers].sort()) === JSON.stringify([...y.p.layers].sort()) && (x.p.shape !== 'roundrect' || near(x.p.rratio, y.p.rratio)),
    (x, i) => `${x.f}.${x.p.num}: ${JSON.stringify(padsB[i].p)}`)
  ok(!bad, `Pads: Anzahl, Netz, Lage, Form, Bohrung, Lagen gleich (${padsB.length})${bad ? ' – ' + bad : ''}`)
  const grA = a.footprints.flatMap(f => f.graphics), grB = b.footprints.flatMap(f => f.graphics)
  ok(grA.length === grB.length, `Bauteilgrafik: Anzahl gleich (${grB.length})`)
  const txA = a.footprints.flatMap(f => f.texts), txB = b.footprints.flatMap(f => f.texts)
  bad = firstBad(txA, txB, (x, y) => x.text === y.text && x.layer === y.layer && nearP(x.at, y.at) && angle(x.rot, y.rot) && x.mirror === y.mirror, x => x.text)
  ok(!bad, `Bauteiltexte gleich (${txB.length})${bad ? ' – ' + bad : ''}`)

  // Leiterbahnen, Vias
  bad = firstBad(a.tracks, b.tracks, (x, y) => nearP(x.a, y.a) && nearP(x.b, y.b) && near(x.w, y.w) && x.layer === y.layer && net(a, x.net) === net(b, y.net) && !!x.m === !!y.m && (!x.m || nearP(x.m, y.m!)), (_, i) => `#${i}`)
  ok(!bad, `Leiterbahnen: Anzahl, Endpunkte, Breite, Lage, Netz gleich (${b.tracks.length})${bad ? ' – ' + bad : ''}`)
  bad = firstBad(a.vias, b.vias, (x, y) => nearP(x.at, y.at) && near(x.d, y.d) && near(x.drill, y.drill) && net(a, x.net) === net(b, y.net), (_, i) => `#${i}`)
  ok(!bad, `Vias gleich (${b.vias.length})${bad ? ' – ' + bad : ''}`)

  // Kontur, Flächen, Grafik
  const ba = bboxOf(a.outline[0] ?? []), bb = bboxOf(b.outline[0] ?? [])
  ok(near(ba.minX, bb.minX) && near(ba.minY, bb.minY) && near(ba.maxX, bb.maxX) && near(ba.maxY, bb.maxY), `Kontur-Rahmen gleich (${(bb.maxX - bb.minX).toFixed(2)} × ${(bb.maxY - bb.minY).toFixed(2)} mm)`)
  ok(a.outline.length === b.outline.length, `Konturen: ${b.outline.length} (Außenkontur + Ausschnitte)`)
  ok(a.zones.length === b.zones.length, `Kupferflächen: Anzahl gleich (${b.zones.length})`)
  // Flächen mit Vorgabe stehen in der Datei zuerst: nur die Reihenfolge darf sich ändern
  const byPour = (bd: Board) => [...bd.zones].sort((x, y) => (x.pour ?? 1e9) - (y.pour ?? 1e9))
  bad = firstBad(byPour(a), byPour(b), (x, y) => x.layer === y.layer && net(a, x.net) === net(b, y.net) && x.filled === y.filled && x.polys.length === y.polys.length
    && x.polys.map((p, k) => keyhole(p, x.holes?.[k])).every((p, k) => { const q = keyhole(y.polys[k], y.holes?.[k]); return p.length === q.length && p.every((pt, j) => nearP(pt, q[j])) }), (_, i) => `#${i}`)
  ok(!bad, `Füllflächen punktgenau gleich${bad ? ' – ' + bad : ''}`)
  ok((a.pours ?? []).length === (b.pours ?? []).length, `Flächenvorgaben: Anzahl gleich (${(b.pours ?? []).length})`)
  bad = firstBad(a.pours ?? [], b.pours ?? [], (x, y) => x.layer === y.layer && net(a, x.net) === net(b, y.net) && near(x.clearance, y.clearance) && near(x.minWidth, y.minWidth) && x.connect === y.connect
    && near(x.thermalGap, y.thermalGap) && near(x.spokeWidth, y.spokeWidth) && x.removeIslands === y.removeIslands && x.priority === y.priority && x.outline.length === y.outline.length, (_, i) => `#${i}`)
  ok(!bad, `Flächenregeln gleich${bad ? ' – ' + bad : ''}`)
  ok((a.pourCutouts ?? []).length === (b.pourCutouts ?? []).length, `Sperrflächen: ${(b.pourCutouts ?? []).length}`)
  ok(a.graphics.filter(g => g.layer !== 'Edge.Cuts').length === b.graphics.filter(g => g.layer !== 'Edge.Cuts').length, 'Grafik außer Kontur: Anzahl gleich')
  bad = firstBad(a.texts, b.texts, (x, y) => x.text === y.text && x.layer === y.layer && nearP(x.at, y.at) && near(x.size, y.size), x => x.text)
  ok(!bad, `Platinentexte gleich (${b.texts.length})${bad ? ' – ' + bad : ''}`)

  // zweiter Rundlauf: Text bleibt gleich (stabil)
  ok(exportKicadPcb(b) === text, 'zweites Schreiben ergibt denselben Text')
  const r = exportKicadReport(a)
  console.log(`  Bericht: übernommen ${r.written.length}, angenähert ${r.approximated.length}, fehlt ${r.missing.length}`)
  for (const s of r.approximated) console.log('    ~ ' + s)
  for (const s of r.missing) console.log('    – ' + s)
  return b
}

// 1. Demo-Platine (Text aus demo.ts)
const demo = importKicadPcb(demoKicadPcb(), 'Demo')
roundTrip('Demo-Platine (demoKicadPcb)', demo)
roundTrip('Demo-Platine ohne Leiterbahnen (bare)', importKicadPcb(demoKicadPcb(true), 'Demo-bare'))

// 2. Alle .kicad_pcb unter resources/ und tests/
const files: string[] = []
const walk = (dir: string) => { for (const e of readdirSync(dir)) { const p = join(dir, e); if (statSync(p).isDirectory()) { if (e !== 'node_modules') walk(p) } else if (p.endsWith('.kicad_pcb')) files.push(p) } }
for (const d of ['resources', 'tests']) walk(d)
ok(files.length > 0, `${files.length} .kicad_pcb-Datei(en) gefunden`)
for (const f of files) roundTrip(f, importKicadPcb(readFileSync(f, 'utf-8'), f))

// 3. In BoardLab bearbeitet: Bauteil auf die Unterseite, gedreht, verschoben; Umriss neu mit Ausschnitt
{
  let e = demo
  const i = e.footprints.findIndex(f => f.pads.length >= 8), j = e.footprints.findIndex(f => f.ref.startsWith('R'))
  e = flipFootprint(e, i)
  e = rotateFootprint(e, j, 37.5)
  e = moveFootprint(e, j, { x: 1.234567, y: -0.5 })
  e = flipFootprint(e, j)
  e = setOutline(e, rectOutline(e.bbox.minX, e.bbox.minY, e.bbox.maxX - e.bbox.minX, e.bbox.maxY - e.bbox.minY))
  e = addCutout(e, rectOutline(e.bbox.minX + 30, e.bbox.minY + 20, 4, 3))
  e = { ...e, pourCutouts: [{ layer: '*', poly: rectOutline(e.bbox.minX + 10, e.bbox.minY + 10, 3, 3) }, { layer: 'F.Cu', poly: rectOutline(e.bbox.minX + 15, e.bbox.minY + 10, 3, 3), keepout: true }] }
  const r = exportKicadReport(e)
  console.log('Bearbeitete Platine (Unterseite, Drehung, neue Kontur, Ausschnitt, Sperrflächen)')
  ok(r.written.some(s => /kontur.*Polygon/i.test(s)), 'geänderte Kontur wird als Polygon geschrieben')
  const b = importKicadPcb(exportKicadPcb(e), 'edit')
  ok(b.footprints[i].side === 'bottom' && b.footprints[j].side === 'bottom', 'Unterseite bleibt Unterseite')
  ok(b.footprints[i].pads.every((p, k) => nearP(p.at, e.footprints[i].pads[k].at) && angle(p.rot, e.footprints[i].pads[k].rot)), 'Pads des gespiegelten Bauteils an gleicher Stelle')
  ok(b.footprints[j].pads.every((p, k) => nearP(p.at, e.footprints[j].pads[k].at)), 'Pads des gedrehten + gespiegelten Bauteils an gleicher Stelle')
  ok(b.footprints[j].graphics.every((g, k) => JSON.stringify(g.shape).length > 0 && g.layer === e.footprints[j].graphics[k].layer), 'Bauteilgrafik auf getauschten Lagen')
  ok(b.outline.length === 2 && b.outline[0].length === 4, `Kontur: Rechteck + Ausschnitt (${b.outline.map(l => l.length).join('/')})`)
  ok((b.pourCutouts ?? []).map(c => c.layer).join() === '*,F.Cu', `Sperrflächen gelesen, die für alle Lagen bleibt eine (${(b.pourCutouts ?? []).map(c => c.layer).join()})`)
  roundTrip('Bearbeitete Platine – zweiter Rundlauf', b)
}

// 4. Vier Lagen, Bogen-Leiterbahn, Füllung mit Aussparung ohne Vorgabe
{
  console.log('Vier Lagen, Bogen, Füllung mit Loch')
  const area = (p: Vec2[]) => Math.abs(p.reduce((s, q, i) => { const r = p[(i + 1) % p.length]; return s + q.x * r.y - r.x * q.y }, 0) / 2)
  const L4 = ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu']
  const e: Board = {
    ...demo, copperLayers: L4, copperThickness: { 'F.Cu': 0.035, 'In1.Cu': 0.0152, 'In2.Cu': 0.0152, 'B.Cu': 0.035 }, stackup: { id: 'JLC04161H-7628' },
    tracks: [...demo.tracks, { layer: 'In1.Cu', a: { x: 110, y: 70 }, m: { x: 112.928932, y: 72.928932 }, b: { x: 110, y: 80 }, w: 0.3, net: 1 }],
    zones: [...demo.zones, { layer: 'In2.Cu', net: 1, polys: [rectOutline(105, 65, 20, 10)], holes: [[rectOutline(110, 68, 4, 4)]], filled: true }]
  }
  const r = exportKicadReport(e)
  ok(r.written.some(s => /Lagenaufbau JLC04161H-7628/.test(s)), 'Lagenaufbau JLC04161H-7628 geschrieben')
  ok(r.written.some(s => /1 feste Kupferform/.test(s)), 'Füllung ohne Vorgabe wird als feste Kupferform mit Netz geschrieben')
  const b = importKicadPcb(exportKicadPcb(e), 'vier')
  ok(JSON.stringify(b.copperLayers) === JSON.stringify(L4), `Kupferlagen ${b.copperLayers.join(', ')}`)
  ok(near(b.copperThickness['In1.Cu'], 0.0152), 'Innenkupfer 15,2 µm aus dem Lagenaufbau gelesen')
  const arc = b.tracks[b.tracks.length - 1]
  ok(!!arc.m && arc.layer === 'In1.Cu' && nearP(arc.m, { x: 112.928932, y: 72.928932 }), 'Bogen-Leiterbahn bleibt Bogen')
  const z = b.zones.find(q => q.layer === 'In2.Cu')
  ok(!!z && z.filled && near(area(z.polys[0]), 200 - 16), `Füllung mit Loch: Fläche ${z ? area(z.polys[0]).toFixed(3) : '?'} mm² (200 − 16)`)
  ok(b.vias.length === e.vias.length && b.footprints.flatMap(f => f.pads).filter(p => p.type === 'thru').every(p => L4.every(l => p.layers.includes(l))), 'Durchsteck-Pads auf allen vier Kupferlagen')
}

{
  // „Mindestens"-Abstand am Pad: In KiCad ersetzt er die Netzklassen beider Seiten, neben einem 230-V-Netz gälte dann der kleinere Wert
  const text = `(kicad_pcb (version 20240108) (general (thickness 1.6)) (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (44 "Edge.Cuts" user)) (net 0 "") (net 1 "L") (net 2 "SIG")
    (gr_rect (start 0 0) (end 40 30) (stroke (width 0.1) (type solid)) (fill none) (layer "Edge.Cuts"))
    (footprint "R" (layer "F.Cu") (at 10 10) (pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu" "F.Mask") (net 2 "SIG"))))`
  const a = importKicadPcb(text, 'T'), run = (hv: number) => { const f = a.footprints[0], b: Board = { ...a, rules: { ...rulesOf(a), clearance: 0.1, classes: [{ name: 'Netz', nets: ['L'], clearance: hv }] }, footprints: [{ ...f, pads: [{ ...f.pads[0], clearance: 0.15 }] }] }; return { t: exportKicadPcb(b), r: exportKicadReport(b) } }
  const gross = run(3), klein = run(0.12), pad = (t: string) => /\(pad "1"[^\n]*/.exec(t)![0]
  ok(!/\(clearance/.test(pad(gross.t)) && gross.r.missing.some(x => /Größerer Abstand an 1 Pad/.test(x)), 'Mindestabstand am Pad verdrängt in KiCad keine Netzklasse mit größerem Abstand, der Bericht nennt es')
  ok(/\(clearance 0\.15\)/.test(pad(klein.t)) && !klein.r.missing.some(x => /Größerer Abstand/.test(x)), 'ist er der größte auf der Platine, kommt er mit')
}

console.log(failed ? `\n${failed} FEHLER` : '\nAlle Prüfungen bestanden.')
process.exit(failed ? 1 : 0)
