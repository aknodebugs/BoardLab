// Rechner prüfen (Leiterbahn, Via, Impedanz, Lagenaufbau, E-Reihen, Teiler, Abstand, „als Regel übernehmen", MCP-Sitzung):
//   npx tsx tests/calc.ts
import { trackCalc, traceCopper, viaCalc, copperResistance } from '../src/core/calc/trace'
import { ipc2221Width } from '../src/core/checks'
import { viaCurrent } from '../src/core/current/ampacity'
import { noPlaneBasis, widthNoPlane } from '../src/core/calc/noPlane'
import { ipc2152Rise } from '../src/core/checks'
import { lineZ, microstrip, pairFormula, pairZ, stripline, striplineCohn, striplineIpc, striplineSym, widthFor, z01, type LineGeom } from '../src/core/calc/impedance'
import { si } from '../src/core/circuit/measure'
import { fmtValue } from '../src/core/circuit/values'
import { decadeValues, dividerNotes, dividerOut, E_VALUES, findDivider, formatOhm, nearestE } from '../src/core/calc/eseries'
import { mainsAdvice, mainsSpacing, peakOf, spacingFor, SPACING_COLS } from '../src/core/calc/clearance'
import { allowedTargets, applyCalc, drcDelta, removePair, upsertClass } from '../src/core/calc/apply'
import { setStackupTool } from '../src/mcp/calc'
import { isPlane, layerRole, lineGeometry, setStackup, stackupChoices, stackupOf } from '../src/core/stackup'
import { parseOhms } from '../src/core/export/passiveValues'
import { emptyBoard } from '../src/core/schematic/toBoard'
import { setLayerCount } from '../src/core/edit/layers'
import { loadProject, saveProject } from '../src/core/edit/project'
import { newPour } from '../src/core/edit/edit'
import { refillZones } from '../src/core/edit/pour'
import { runDrc } from '../src/core/drc'
import { netRules, rulesOf } from '../src/core/rules'
import { Session } from '../src/mcp/session'
import type { Board, Track } from '../src/core/model'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const near = (a: number | undefined, b: number, tol: number) => a !== undefined && Number.isFinite(a) && Math.abs(a - b) <= tol
const f = (v: number | undefined, d = 3) => v === undefined ? '–' : v.toFixed(d)

console.log('Leiterbahn (IPC-2221)')
{
  const r = trackCalc({ current: 1, dT: 10, t: 0.035, outer: true })
  ok(near(r.width, 0.3004, 0.0005) && r.ruleWidth === 0.35, `1 A außen: ${f(r.width, 4)} mm → Regel ${r.ruleWidth} mm`)
  ok(near(trackCalc({ current: 1, t: 0.035, outer: false }).width, 0.7814, 0.0005), `1 A innen: ${f(trackCalc({ current: 1, t: 0.035, outer: false }).width, 4)} mm`)
  // Lage und Kupfer wie im Rechner der App: innen erst ab 3 Lagen, ohne Platine 17,5 µm innen
  const two = emptyBoard('zwei'), four = setLayerCount(emptyBoard('vier'), { n: 4 }).board
  const c0 = traceCopper(null, true), c2 = traceCopper(two, true), c4 = traceCopper(four, true)
  ok(c0.inner && c0.t === 0.0175 && !c2.inner && c2.t === 0.035 && c4.inner && c4.t === four.copperThickness['In1.Cu'], `Kupfer: ohne Platine innen ${c0.t * 1000} µm, 2 Lagen innen → außen ${c2.t * 1000} µm, 4 Lagen innen ${c4.t * 1000} µm`)
  ok(near(ipc2221Width(3, 0.07, 20, true), 0.4488, 0.0005), `3 A, 70 µm, 20 K: ${f(ipc2221Width(3, 0.07, 20, true), 4)} mm`)
  ok(near(copperResistance(0.035, 100, 20) * 1000, 49.26, 0.01) && near(copperResistance(0.035, 100, 35) * 1000, 52.17, 0.01), `1 mm × 35 µm × 100 mm: ${f(copperResistance(0.035, 100) * 1000, 2)} mΩ bei 20 °C, ${f(copperResistance(0.035, 100, 35) * 1000, 2)} mΩ bei 35 °C`)
  const l = trackCalc({ current: 1, t: 0.035, outer: true, length: 50 })
  ok(l.tempC === 35 && near(l.resistance! * 1000, 86.81, 0.05) && near(l.drop!, l.resistance!, 1e-12) && near(l.power!, l.resistance!, 1e-12), `1 A über 50 mm: ${f(l.resistance! * 1000, 1)} mΩ, ${f(l.drop! * 1000, 1)} mV, ${f(l.power! * 1000, 1)} mW bei ${l.tempC} °C`)
}

console.log('Via')
{
  const v = viaCalc({ drill: 0.3, plating: 0.018, length: 1.6 })
  // Kupferwand π·(0,3 + 0,018)·0,018 = 0,01798 mm²: 0,048·10^0,44·(27,87 mil²)^0,725 = 1,476 A; 1,6 mm/(58·0,01798) = 1,534 mΩ
  ok(near(v.capacity, 1.4760, 0.001) && near(v.resistance * 1000, 1.534, 0.002), `0,3 mm: trägt ${f(v.capacity, 4)} A, ${f(v.resistance * 1000, 3)} mΩ`)
  ok(viaCalc({ drill: 0.3, length: 1.6, current: 3 }).count === 3, 'für 3 A: 3 Vias')
  ok(near(viaCalc({ drill: 0.2, length: 1.6 }).capacity, 1.1224, 0.001) && near(viaCalc({ drill: 0.3, plating: 0.025, length: 1.6 }).capacity, 1.9023, 0.001), 'Bohrung 0,2 mm → 1,122 A, Hülse 25 µm → 1,902 A')
  ok(near(viaCurrent(0.3), 1.4760, 0.001) && near(viaCurrent(0.3, 10), 1.4760, 0.001) && viaCurrent(0) === 0, 'viaCurrent rechnet mit derselben Kupferwand, ohne Loch 0 A')
}

console.log('Mikrostreifen (Hammerstad-Jensen)')
{
  const m = microstrip(0.3, 0.2, 4.5, 0.035)
  ok(near(m.z, 54.0, 0.05) && near(m.eeff, 3.19, 0.005), `w 0,3 h 0,2 t 35 µm εr 4,5: ${f(m.z, 2)} Ω, εeff ${f(m.eeff)}`)
  ok(near(microstrip(0.3, 0.2, 4.5, 0).z, 56.99, 0.05), `ohne Dicke: ${f(microstrip(0.3, 0.2, 4.5, 0).z, 2)} Ω`)
  ok(near(m.ipc, 52.61, 0.05), `IPC-2141A: ${f(m.ipc, 2)} Ω`)
  ok(near(microstrip(0.376, 0.2, 4.5, 0).z, 50.03, 0.1) && near(z01(1), 126.42, 0.01), `u = 1,88: ${f(microstrip(0.376, 0.2, 4.5, 0).z, 2)} Ω; Luftleitung u = 1: ${f(z01(1), 2)} Ω`)
  const g: LineGeom = { kind: 'micro', h: 0.2104, er: 4.4, t: 0.035 }
  const w = widthFor(g, 50)!
  ok(near(w.w, 0.372, 0.002) && near(w.res.delay, 5.955, 0.01) && near(widthFor(g, 50, undefined, true)?.w, 0.35, 0.002), `JLC 7628: 50 Ω bei ${f(w.w)} mm, ${f(w.res.delay)} ps/mm; IPC-Formel ${f(widthFor(g, 50, undefined, true)?.w)} mm`)
  ok(near(widthFor({ kind: 'micro', h: 0.0994, er: 4.1, t: 0.035 }, 50)?.w, 0.175, 0.002), `JLC 3313: ${f(widthFor({ kind: 'micro', h: 0.0994, er: 4.1, t: 0.035 }, 50)?.w)} mm`)
  ok(near(widthFor({ kind: 'micro', h: 1.53, er: 4.5, t: 0.035 }, 50)?.w, 2.83, 0.01), `2 Lagen (h 1,53): ${f(widthFor({ kind: 'micro', h: 1.53, er: 4.5, t: 0.035 }, 50)?.w, 2)} mm`)
  const zs = [0.2, 0.3, 0.35].map(x => lineZ(g, x).z)
  ok(near(zs[0], 67.94, 0.05) && near(zs[1], 56.09, 0.05) && near(zs[2], 51.71, 0.05), `Tabelle 7628: ${zs.map(z => f(z, 2)).join(' / ')} Ω`)
  let falls = true
  for (let x = 0.02; x < 15; x *= 1.2) if (lineZ(g, x * 1.2).z >= lineZ(g, x).z) falls = false
  ok(falls && near(lineZ(g, widthFor(g, 72.5)!.w).z, 72.5, 0.01), 'Z fällt mit der Breite, Breite für 72,5 Ω ergibt wieder 72,5 Ω')
  ok(widthFor(g, 5000) === null && widthFor(g, 1) === null, 'nicht erreichbare Ziele: null')
}

console.log('Streifenleiter (Wheeler/Wadell)')
{
  ok(near(striplineSym(0.2, 0.5, 4.5, 0.0175), 48.85, 0.05) && near(striplineIpc(0.2, 0.5, 4.5, 0.0175), 47.45, 0.05), `w 0,2 b 0,5 t 17,5 µm: ${f(striplineSym(0.2, 0.5, 4.5, 0.0175), 2)} Ω (IPC ${f(striplineIpc(0.2, 0.5, 4.5, 0.0175), 2)})`)
  const thin = striplineSym(0.2, 0.5, 4.5, 1e-9), cohn = striplineCohn(0.2, 0.5, 4.5)
  ok(near(thin, 53.2, 0.05) && Math.abs(thin / cohn - 1) < 0.001, `t → 0: ${f(thin, 2)} Ω, Cohn exakt ${f(cohn, 2)} Ω`)
  ok(Number.isFinite(striplineSym(0.2, 0.5, 4.5, 0)) && near(striplineSym(0.2, 0.5, 4.5, 0), 53.2, 0.05), 't = 0 genau: endlich (kein NaN)')
  ok(near(striplineSym(0.15, 0.5, 4.6, 0.0152), 55.43, 0.05), `w 0,15 b 0,5 εr 4,6: ${f(striplineSym(0.15, 0.5, 4.6, 0.0152), 2)} Ω`)
  ok(near(stripline(0.15, 0.2, 0.4, 4.4, 0.0152).z, 59.51, 0.05), `außermittig h1 0,2 / h2 0,4: ${f(stripline(0.15, 0.2, 0.4, 4.4, 0.0152).z, 2)} Ω`)
  ok(near(stripline(0.15, 0.2, 0.2, 4.4, 0.0152).z, striplineSym(0.15, 0.4152, 4.4, 0.0152), 1e-9) && near(stripline(0.15, 0.2, 0.2, 4.4, 0.0152).z, 51.6, 0.05), 'mittig = symmetrisch mit b = 0,4152 → 51,60 Ω')
}

// Formelwerte nach IPC-2141A nur noch als Vergleich; gerechnet wird mit der Feldrechnung (tests/impedanceRef.ts prüft sie)
console.log('Differenzpaare')
{
  ok(near(pairFormula({ kind: 'micro', h: 0.2, er: 4.5, t: 0.035 }, 0.3, 0.2).z, 88.16, 0.05), `IPC-Formel w 0,3 s 0,2: ${f(pairFormula({ kind: 'micro', h: 0.2, er: 4.5, t: 0.035 }, 0.3, 0.2).z, 2)} Ω`)
  const g7628: LineGeom = { kind: 'micro', h: 0.2104, er: 4.4, t: 0.035 }
  ok(near(pairFormula(g7628, 0.2, 0.2).z, 109.69, 0.05) && near(pairZ(g7628, 0.2, 0.2).z, 110.35, 0.1), `7628 w 0,2 s 0,2: IPC-Formel ${f(pairFormula(g7628, 0.2, 0.2).z, 2)} Ω, Feldrechnung ${f(pairZ(g7628, 0.2, 0.2).z, 2)} Ω`)
  ok(near(widthFor(g7628, 90, 0.2)?.w, 0.321, 0.002) && near(widthFor({ kind: 'micro', h: 0.0994, er: 4.1, t: 0.035 }, 90, 0.127)?.w, 0.157, 0.002), `USB 90 Ω: 7628 ${f(widthFor(g7628, 90, 0.2)?.w)} mm, 3313 mit 0,127 mm ${f(widthFor({ kind: 'micro', h: 0.0994, er: 4.1, t: 0.035 }, 90, 0.127)?.w)} mm`)
  const sp = pairFormula({ kind: 'strip', h1: (0.5 - 0.0152) / 2, h2: (0.5 - 0.0152) / 2, er: 4.6, t: 0.0152 }, 0.15, 0.2).z
  ok(near(sp, 98.8, 0.05), `Streifenleiter-Paar (Beiwert 0,347): ${f(sp, 2)} Ω`)
}

console.log('Lagenaufbau')
const b2 = emptyBoard('zwei')
const b4 = setLayerCount(emptyBoard('vier'), { n: 4 }).board
const b6 = setLayerCount(emptyBoard('sechs'), { n: 6 }).board
{
  const one = setLayerCount(emptyBoard('eins'), { n: 1 }).board
  ok(stackupOf(one).id === 'none' && lineGeometry(one, 'F.Cu').kind === 'none', '1 Lage: kein Aufbau, keine Impedanz')
  const s2 = stackupOf(b2), g2 = lineGeometry(b2, 'F.Cu')
  ok(s2.id === 'fr4-2l' && s2.assumed && g2.kind === 'micro' && near(g2.h, 1.53, 1e-9) && g2.er === 4.5 && !!g2.twoLayer && !!g2.warn, `2 Lagen: ${s2.id}, Mikrostreifen h ${g2.kind === 'micro' ? g2.h : '?'} mm, geschätzt, Hinweis auf 4 Lagen`)
  const s4 = stackupOf(b4), g4 = lineGeometry(b4, 'F.Cu'), g4b = lineGeometry(b4, 'B.Cu')
  ok(s4.id === 'JLC04161H-7628' && s4.assumed, '4 Lagen: JLC04161H-7628, angenommen')
  ok(g4.kind === 'micro' && g4.h === 0.2104 && g4.er === 4.4 && g4.ref === 'In1.Cu' && g4.planned && !g4.warn && g4b.kind === 'micro' && g4b.ref === 'In2.Cu', 'F.Cu/B.Cu: Mikrostreifen über In1/In2, h 0,2104, εr 4,4 (Fläche vorgesehen)')
  ok(lineGeometry(b4, 'In1.Cu').kind === 'plane' && isPlane(b4, 'In1.Cu') && layerRole(b4, 'In1.Cu').role === 'frei', 'In1.Cu leer, als GND vorgesehen → Fläche (im Lagen-Dialog „frei")')
  const x4 = { ...b4, stackup: { id: 'JLC04161H-3313' } }
  const gx = lineGeometry(x4, 'F.Cu')
  ok(gx.kind === 'micro' && gx.h === 0.0994 && gx.er === 4.1 && !stackupOf(x4).assumed, 'gewählt JLC04161H-3313: h 0,0994, εr 4,1, nicht angenommen')
  ok(stackupOf({ ...b4, stackup: { id: 'JLC06161H' } }).id === 'JLC04161H-7628', 'Aufbau für 6 Lagen auf 4 Lagen: ignoriert, Standard')
  ok(stackupOf({ ...b4, thickness: 1.0 }).id === 'estimate' && stackupOf({ ...b4, thickness: 1.0 }).diel[0].h === 0.2104 && stackupOf({ ...b4, thickness: 1.0 }).assumed, 'andere Dicke: geschätzt, außen 0,2104 mm')
  ok(stackupChoices(4).length === 4 && stackupChoices(6).length === 3, 'Auswahl: 4 Aufbauten für 4 Lagen, 3 für 6 Lagen')
  // Lagenzahl ändern löscht die Wahl; gleiche Zahl ändert nichts
  const back = setLayerCount(x4, { n: 2 })
  ok(back.ok && back.board.stackup === undefined && setLayerCount(x4, { n: 4 }).board === x4, '4 → 2 Lagen löscht den Aufbau, 4 → 4 lässt die Platine unverändert')
  // 6 Lagen
  ok(stackupOf(b6).id === 'JLC06161H', '6 Lagen: JLC06161H')
  // h2 = Prepreg 2116 zwischen den Kernen 0,1088 + Innenkupfer 0,0175 (danach 0,0152) + Kern 0,55 mm
  const s = lineGeometry(b6, 'In2.Cu')
  ok(s.kind === 'strip' && near(s.h1, 0.55, 1e-9) && near(s.h2, 0.1088 + 0.0175 + 0.55, 1e-4) && near(s.er, 4.554, 0.005) && s.refs.join() === 'In1.Cu,In4.Cu', `In2.Cu: Streifenleiter h1 ${s.kind === 'strip' ? f(s.h1, 4) : '?'} / h2 ${s.kind === 'strip' ? f(s.h2, 4) : '?'} mm, εr ${s.kind === 'strip' ? f(s.er) : '?'}`)
  const b6s = setStackup(b6, 'JLC06161H').board
  const s6 = lineGeometry(b6s, 'In2.Cu'), t6 = lineGeometry(b6s, 'F.Cu')
  ok(s6.kind === 'strip' && near(s6.h2, 0.1088 + 0.0152 + 0.55, 1e-4) && t6.kind === 'micro' && t6.h === 0.0994 && t6.er === 4.1, 'nach setStackup: Innenkupfer 15,2 µm → h2 0,6740; F.Cu h 0,0994, εr 4,1')
}

console.log('Flächen erkennen')
{
  const nets = ['', 'GND', 'SIG']
  const tr: Track = { layer: 'In1.Cu', a: { x: 5, y: 5 }, b: { x: 20, y: 5 }, w: 0.2, net: 2 }
  const poly = [[{ x: 1, y: 1 }, { x: 70, y: 1 }, { x: 70, y: 50 }, { x: 1, y: 50 }]]
  const sig: Board = { ...b4, nets, tracks: [tr] }
  ok(!isPlane(sig, 'In1.Cu') && layerRole(sig, 'In1.Cu').role === 'Signal', 'Innenlage mit Bahnen: Signal')
  const zoned: Board = { ...sig, zones: [{ layer: 'In1.Cu', net: 1, polys: poly, filled: true }] }
  ok(isPlane(zoned, 'In1.Cu') && layerRole(zoned, 'In1.Cu').role === 'Fläche GND', 'Füllung ohne Vorgabe (wie aus KiCad) zählt als Fläche')
  ok(!isPlane({ ...sig, zones: [{ layer: 'In1.Cu', net: 1, polys: poly, filled: true, tear: true }] }, 'In1.Cu'), 'Teardrop zählt nicht')
  const s6 = { ...b6, nets }
  ok(!isPlane(s6, 'In2.Cu') && isPlane({ ...s6, zones: [{ layer: 'In2.Cu', net: 1, polys: poly, filled: true }] }, 'In2.Cu'), '6 Lagen: In2.Cu (Signal) wird mit Füllung zur Fläche')
  const g = lineGeometry(sig, 'F.Cu')
  ok(g.kind === 'micro' && g.ref === 'In2.Cu' && near(g.h, 0.2104 + 0.0175 + 1.065, 1e-9) && !!g.warn, `Außenlage über reiner Signallage: Bezug erst In2.Cu, h ${g.kind === 'micro' ? f(g.h, 4) : '?'} mm, mit Hinweis`)
  // 2 Lagen: „vorgesehene Fläche, noch nicht angelegt" nur, solange auf der Gegenseite keine Fläche liegt
  const two: Board = { ...b2, nets }
  const bare = lineGeometry(two, 'F.Cu'), poured = lineGeometry({ ...two, pours: [newPour(two, 'B.Cu', 1, two.outline[0])] }, 'F.Cu')
  const zoned2 = lineGeometry({ ...two, zones: [{ layer: 'B.Cu', net: 1, polys: poly, filled: true }] }, 'F.Cu')
  ok(bare.kind === 'micro' && bare.planned && poured.kind === 'micro' && !poured.planned && poured.ref === 'B.Cu' && zoned2.kind === 'micro' && !zoned2.planned, '2 Lagen: mit GND-Fläche unten nicht mehr „vorgesehen", ohne Fläche schon')
}

console.log('Aufbau setzen und speichern')
{
  const r = setStackup(b4, 'JLC04161H-3313')
  ok(r.board.copperThickness['In1.Cu'] === 0.0152 && r.board.copperThickness['In2.Cu'] === 0.0152 && r.changes.some(c => c.includes('17,5 → 15,2 µm')) && r.board.stackup?.id === 'JLC04161H-3313', `Innenkupfer: ${r.changes.join(' · ')}`)
  const oz2: Board = { ...b4, copperThickness: { ...b4.copperThickness, 'F.Cu': 0.07, 'B.Cu': 0.07 } }
  const r2 = setStackup(oz2, 'JLC04161H-3313')
  ok(r2.board.copperThickness['F.Cu'] === 0.07 && r2.board.copperThickness['B.Cu'] === 0.07 && r2.changes.some(c => c.includes('Außenkupfer 70 µm bleibt')), '2 oz außen bleibt 70 µm')
  const p70 = setStackupTool(b4, { outer_um: 70 }), o70 = p70.out as { price?: string }, back = setStackupTool(p70.board!, { outer_um: 35 })
  ok(p70.board!.copperThickness['F.Cu'] === 0.07 && p70.board!.copperThickness['B.Cu'] === 0.07 && /\d \$ mehr bei 5 Stück/.test(o70.price ?? '') && setStackupTool(b4, { outer_um: 70, preview: true }).board === null, `Außenkupfer 70 µm wählbar: ${o70.price}`)
  ok(back.board!.copperThickness['F.Cu'] === 0.035 && !(back.out as { price?: string }).price, 'zurück auf 35 µm ohne Mehrpreis')
  const in70 = setStackupTool(b4, { inner_um: 70 }), in15 = setStackupTool(in70.board!, { inner_um: 15 }), inn = (b: typeof b4 | null) => b!.copperLayers.slice(1, -1).map(l => b!.copperThickness[l]); let no = ''; try { setStackupTool({ ...b4, copperLayers: ['F.Cu', 'B.Cu'] }, { inner_um: 70 }) } catch (e) { no = (e as Error).message }
  ok(inn(in70.board).every(t => t === 0.07) && in70.board!.copperThickness['F.Cu'] !== 0.07 && /nicht geprüft/.test((in70.out as { inner_note?: string }).inner_note ?? '') && inn(in15.board).every(t => t === 0.0152) && /keine Innenlagen/.test(no), 'Innenkupfer 70 µm wählbar, Grenzen des Fertigers als nicht geprüft genannt; zwei Lagen: abgelehnt')
  let threw = false
  try { setStackup(b4, 'JLC06161H') } catch { threw = true }
  ok(threw, 'Aufbau mit falscher Lagenzahl wird abgelehnt')
  const re = loadProject(saveProject(r.board))
  ok(re.stackup?.id === 'JLC04161H-3313' && stackupOf(re).id === 'JLC04161H-3313', 'Speichern und Laden behält den Aufbau')
  const old = loadProject(saveProject(b4))
  ok(old.stackup === undefined && stackupOf(old).id === 'JLC04161H-7628', 'altes Projekt ohne Aufbau lädt mit Standard')
  const cu = setStackup(b4, 'custom', [{ kind: 'prepreg', h: 0.1, er: 4 }, { kind: 'core', h: 1.2, er: 4.6 }, { kind: 'prepreg', h: 0.1, er: 4 }])
  ok(stackupOf(cu.board).id === 'custom' && lineGeometry(cu.board, 'F.Cu').kind === 'micro' && (lineGeometry(cu.board, 'F.Cu') as { h: number }).h === 0.1, 'eigene Werte')
}

console.log('E-Reihen')
{
  const n = nearestE(5000, 'E24')
  ok(n.value === 5100 && near(n.err, 0.02, 1e-9) && n.below === 4700 && n.above === 5100, `5000 in E24 → 5,1 k (+${(n.err * 100).toFixed(1)} %), darunter 4,7 k`)
  ok(nearestE(5000, 'E12').value === 4700 && nearestE(5000, 'E96').value === 4990, 'E12 → 4,7 k, E96 → 4,99 k')
  ok(nearestE(9500, 'E12').value === 10000 && nearestE(2900, 'E6').value === 3300 && nearestE(3900, 'E6').value === 3300 && nearestE(0.47, 'E12').value === 0.47, 'über Dekadengrenzen, logarithmisch, kleine Werte exakt')
  ok(E_VALUES.E96.every((v, i) => Math.round(100 * 10 ** (i / 96)) === Math.round(v * 100)) && E_VALUES.E48.every((v, i) => Math.round(100 * 10 ** (i / 48)) === Math.round(v * 100)), 'E96 und E48 folgen 10^(i/n) mit drei Stellen')
  ok(E_VALUES.E24.length === 24 && [2.7, 3.0, 3.3, 4.7, 8.2].every(v => E_VALUES.E24.includes(v)) && E_VALUES.E6.join() === '1,1.5,2.2,3.3,4.7,6.8', 'E24 mit 2,7 / 3,0 / 3,3 / 4,7 / 8,2; E6 stimmt')
  ok(formatOhm(999.9) === '1 kΩ' && formatOhm(999900) === '1 MΩ' && formatOhm(998) === '998 Ω' && si(0.9999, 'V') === '1 V' && si(999.95, 'V') === '1 kV' && si(0.0012, 'A') === '1,2 mA' && fmtValue(999.96, 'Ω') === '1 kΩ', 'gerundete Werte tragen die passende Einheit: 999,9 Ω sind 1 kΩ')
  // alle Normwertpaare durchprobiert: 400 V → 2,5 V mit E96 geht auf 0,11 %, 325 V → 1 V mit E24 auf 0,15 %
  const brute = (ratio: number, series: 'E24' | 'E96') => { let b = 9; for (const m1 of E_VALUES[series]) for (const m2 of E_VALUES[series]) for (let d = -6; d <= 6; d++) { const q = m2 * 10 ** d; b = Math.min(b, Math.abs(q / (m1 + q) / ratio - 1)) } return b }
  for (const [ratio, series] of [[2.5 / 400, 'E96'], [1 / 325, 'E24'], [0.999, 'E24'], [0.5, 'E12' as 'E24'], [3.3 / 5, 'E24']] as const) { const h = findDivider({ ratio, series, sum: 20e3 }), b = brute(ratio, series); ok(h.length > 0 && Math.abs(Math.abs(h[0].err) - b) < 1e-9 && h.every(x => x.r1 >= 10 && x.r2 >= 10), `Teiler ${ratio.toPrecision(3)} (${series}): bester Vorschlag ${formatOhm(h[0]?.r1)}/${formatOhm(h[0]?.r2)} mit ${(100 * h[0]?.err).toFixed(3)} %, so gut wie Durchprobieren`) }
  ok(/geht dieses Verhältnis nicht/.test(dividerNotes(findDivider({ ratio: 1e-7, series: 'E24', sum: 20e3 }), 400)[0]) && /geht dieses Verhältnis nicht/.test(dividerNotes([], 400)[0]), 'unerreichbares Verhältnis: Hinweis statt stiller Abweichung')
  ok(dividerNotes(findDivider({ ratio: 3.3 / 5, series: 'E24', sum: 20e3 }), 5).length === 0 && /7,9 W|8 W|8,\d W/.test(dividerNotes(findDivider({ ratio: 2.5 / 400, series: 'E96', sum: 20e3 }), 400).join()), '400 V an 20 kΩ: Hinweis auf rund 8 W Verlust')
  ok(formatOhm(5100) === '5,1 kΩ' && formatOhm(4990) === '4,99 kΩ' && formatOhm(470) === '470 Ω' && formatOhm(1e6) === '1 MΩ', `Anzeige: ${formatOhm(5100)}, ${formatOhm(4990)}, ${formatOhm(470)}, ${formatOhm(1e6)}`)
  ok(parseOhms('4k7') === 4700 && parseOhms('5,1 k') === 5100 && parseOhms('5000') === 5000, 'Eingabe 4k7, 5,1 k, 5000')
  ok(decadeValues(5000, 'E12').join() === '1000,1200,1500,1800,2200,2700,3300,3900,4700,5600,6800,8200' && decadeValues(13000, 'E96').includes(13700), 'Werte der Dekade ohne Gleitkomma-Rest')
}

console.log('Spannungsteiler')
{
  const d = findDivider({ ratio: 3.3 / 5, series: 'E24', sum: 20e3 })
  const v = (h: { ratio: number }) => 5 * h.ratio
  ok(d[0]?.r1 === 4700 && d[0].r2 === 9100 && near(v(d[0]), 3.2971, 1e-4) && near(d[0].err * 100, -0.088, 0.001), `1.: ${d[0]?.r1}/${d[0]?.r2} → ${f(v(d[0]), 4)} V (${f(d[0]?.err * 100)} %)`)
  ok(d[1]?.r1 === 6200 && d[1].r2 === 12000 && near(v(d[1]), 3.2967, 1e-4), `2.: ${d[1]?.r1}/${d[1]?.r2} → ${f(v(d[1]), 4)} V`)
  ok(d[2]?.r1 === 20000 && d[2].r2 === 39000 && near(v(d[2]), 3.3051, 1e-4) && near(d[2].err * 100, 0.154, 0.001), `3.: ${d[2]?.r1}/${d[2]?.r2} → ${f(v(d[2]), 4)} V (+${f(d[2]?.err * 100)} %)`)
  ok(!d.some(h => h.r1 === 2000 && h.r2 === 3900) && d.every(h => Number.isInteger(h.r1) && Number.isInteger(h.r2)), 'gleiches Verhältnis 2 k/3,9 k nur einmal; Werte exakt')
  const e96 = findDivider({ ratio: 3.3 / 5, series: 'E96', sum: 20e3 })
  ok(e96[0]?.r1 === 13700 && e96[0].r2 === 26700 && near(5 * e96[0].ratio, 3.3045, 1e-4) && near(e96[0].err * 100, 0.135, 0.001), `E96: ${e96[0]?.r1}/${e96[0]?.r2} → ${f(5 * e96[0]?.ratio, 4)} V`)
  const e12 = findDivider({ ratio: 3.3 / 5, series: 'E12', sum: 20e3 })
  ok(e12[0]?.r1 === 12000 && e12[0].r2 === 22000 && near(5 * e12[0].ratio, 3.2353, 1e-4) && e12[1]?.r1 === 3300 && e12[1].r2 === 6800 && near(e12[1].err * 100, 2.01, 0.01), `E12: ${e12[0]?.r1}/${e12[0]?.r2} (${f(e12[0]?.err * 100, 2)} %), dann ${e12[1]?.r1}/${e12[1]?.r2} (+${f(e12[1]?.err * 100, 2)} %)`)
  const fb = findDivider({ ratio: 0.8 / 3.3, series: 'E24', sum: 100e3 })
  ok(fb[0]?.r1 === 75000 && fb[0].r2 === 24000 && near(0.8 / fb[0].ratio, 3.3, 1e-6) && fb[1]?.r1 === 47000 && fb[1].r2 === 15000 && near(0.8 / fb[1].ratio, 3.3067, 1e-4), `Rückführung 0,8 V → 3,3 V: ${fb[0]?.r1}/${fb[0]?.r2}, dann ${fb[1]?.r1}/${fb[1]?.r2}`)
  const o = dividerOut(5, 4700, 9100), ol = dividerOut(5, 4700, 9100, 10e3)
  ok(near(o.vout, 3.2971, 1e-4) && near(o.current * 1000, 0.3623, 1e-4) && near(ol.vout, 2.517, 0.005), `belastet mit 10 k: ${f(ol.vout)} V (unbelastet ${f(o.vout, 4)} V, ${f(o.current * 1000, 4)} mA)`)
  ok(findDivider({ ratio: 1.2, series: 'E24', sum: 1e4 }).length === 0, 'unmögliches Verhältnis: leer')
  // gleiches Verhältnis aus zwei Dekaden unterscheidet sich nur im Rundungsrest – die Summe nahe am Wunsch muss gewinnen
  const e48 = findDivider({ ratio: 3.1 / 12, series: 'E48', sum: 1000 })
  ok(e48[0]?.r1 === 511 && e48[0].r2 === 178 && !e48.some(h => h.r1 === 51.1), `E48 12 V → 3,1 V, etwa 1 kΩ: ${e48[0]?.r1}/${e48[0]?.r2} (nicht 51,1/17,8)`)
  const e96b = findDivider({ ratio: 5 / 12, series: 'E96', sum: 2000 })
  ok(e96b.some(h => h.r1 === 619 && h.r2 === 442) && !e96b.some(h => h.r1 === 61.9), 'E96 12 V → 5 V, etwa 2 kΩ: 619/442 statt 61,9/44,2')
  let far = 0
  for (const series of ['E6', 'E12', 'E24', 'E48', 'E96'] as const) for (let sum = 1000; sum <= 5000; sum += 500) for (let vo = 0.5; vo < 12; vo += 0.1) {
    const h = findDivider({ ratio: vo / 12, series, sum })[0]
    if (h && Math.abs(Math.log10(h.sum / sum)) > 0.5 + 1e-6) far++
  }
  ok(far === 0, `erste Zeile liegt immer höchstens eine halbe Dekade neben der gewünschten Summe (${far} Ausreißer)`)
}

console.log('Abstand nach Spannung (IPC-2221A Tab. 6-1)')
{
  ok(spacingFor(12, 'B2') === 0.1 && spacingFor(12, 'B1') === 0.05 && spacingFor(48, 'B2') === 0.6, '12 V: 0,1 außen / 0,05 innen; 48 V: 0,6 außen')
  const p = peakOf(230, true)
  ok(near(p, 325.27, 0.01) && spacingFor(p, 'B2') === 2.5 && spacingFor(p, 'B1') === 0.25 && spacingFor(p, 'B4') === 0.8, `230 V eff. = ${f(p, 2)} V Spitze → 2,5 / 0,25 / 0,8 mm`)
  ok(spacingFor(1000, 'B2') === 5 && spacingFor(1000, 'B1') === 1.5 && near(spacingFor(1000, 'B4'), 2.325, 1e-9), '1000 V: 5,0 / 1,5 / 2,325 mm')
  ok(spacingFor(300, 'B2') === 1.25 && spacingFor(301, 'B2') === 2.5, '300 V: 1,25 mm außen ohne Lack, ab 301 V 2,5 mm')
  ok(spacingFor(30, 'B2') === 0.1 && spacingFor(30.1, 'B2') === 0.6, 'Zeilengrenze 30 V')
  const m = mainsAdvice(230, true)
  ok(m.length === 2 && /kategorie II\).*2,5 mm.*5,0 mm.*1,5\/3,0 mm/.test(m[0]) && /Kategorie III\).*3,0\/5,5 mm.*3,0\/5,5 mm/.test(m[1]), '230 V: Kriechstrecke 2,5/5,0 und Luftstrecke 1,5/3,0 mm mit Stecker, je 3,0/5,5 mm fest angeschlossen')
  // IEC 60664-1 Tab. F.4 (Verschmutzungsgrad 2, Gruppe III): 400 V 4,0 mm, 800 V 8,0 mm, dazwischen linear; Tab. F.2: 4 kV 3,0 mm, 6 kV 5,5 mm, 8 kV 8,0 mm
  const h = mainsAdvice(400, true), g = mainsAdvice(325, false), x = mainsAdvice(690, true)
  ok(mainsAdvice(24, false).length === 0 && /für 400 V.*4,0 mm.*8,0 mm.*1,5\/3,0 mm/.test(h[0]) && /4,0\/8,0 mm, Luftstrecke 3,0\/5,5 mm/.test(h[1]), '24 V: nichts; 400 V zwischen Außenleitern: Kriechstrecke 4,0/8,0 mm statt der Werte für 250 V')
  ok(/3,3 mm.*6,5 mm/.test(g[0]) && /6,9 mm.*13,8 mm.*3,0\/5,5 mm/.test(x[0]) && /5,5\/8,0 mm/.test(x[1]), 'Zwischenkreis 325 V Gleichspannung 3,3/6,5 mm; 690 V: 6,9/13,8 mm und Luftstrecke eine Stufe höher')
  // Tab. F.1, Zeile 1000 V: 6 kV (II) und 8 kV (III); Tab. F.2: 5,5/8,0 mm und 8,0/14 mm
  const k = mainsAdvice(1000, true), s2 = mainsSpacing(1000, true, 2)!, s3 = mainsSpacing(1000, true, 3)!
  ok(/Luftstrecke 5,5\/8,0 mm/.test(k[0]) && /Luftstrecke 8,0\/14,0 mm/.test(k[1]) && s2.air.join() === '5.5,8' && s3.air.join() === '8,14' && s2.creep.join() === '10,20', '1000 V Wechselspannung: Luftstrecke 5,5/8,0 mm (II) und 8,0/14,0 mm (III)')
  ok(mainsSpacing(230, true, 2)!.creep.join() === '2.5,5' && mainsSpacing(60, false, 2) === undefined && mainsSpacing(48, true, 2) === undefined && mainsSpacing(1500, false, 2) === undefined, '230 V: Regel mit 2,5 bzw. 5,0 mm; 60 V Gleichspannung ist keine Netzspannung')
  ok(mainsAdvice(1500, false).length === 1 && !/\d,\d mm/.test(mainsAdvice(1500, false)[0]), 'über 1000 V: keine Zahl, Verweis auf die Norm')
  // Tab. 6-1 Spalte A6 (Anschlüsse ohne Lack) und Ausgabe C, Spalte B4 (Lötstopplack)
  ok(spacingFor(12, 'A6') === 0.13 && spacingFor(24, 'A6') === 0.25 && spacingFor(48, 'A6') === 0.4 && spacingFor(p, 'A6') === 1.5, '24 V: blanke Pads 0,25 mm, nicht 0,1 mm wie blanke Bahnen')
  ok(spacingFor(24, 'B4C') === 0.075 && spacingFor(48, 'B4C') === 0.3 && spacingFor(p, 'B4C') === 1.6 && SPACING_COLS.every(c => spacingFor(48, c.col) > 0), 'Lötstopplack nach Ausgabe C: 0,075 / 0,3 / 1,6 mm')
}

console.log('Als Regel übernehmen')
{
  const base: Board = { ...emptyBoard('regeln'), nets: ['', '+5V', 'VIN', 'USB_D+', 'USB_D-', 'SIG'] }
  ok(!allowedTargets('track').includes('base') && !allowedTargets('impedance').includes('base') && allowedTargets('clearance').includes('base') && allowedTargets('track').includes('net') && !allowedTargets('via').includes('net'), 'Grundregel nie für Breiten; Netz nur beim Leiterbahnrechner')
  const withCls: Board = { ...base, rules: { ...rulesOf(base), classes: [{ name: 'Versorgung', nets: ['+5V'] }] } }
  const c = applyCalc(withCls, { kind: 'class', name: 'Versorgung' }, { trackWidth: 0.35, current: 1 })
  const cls = rulesOf(c.board).classes[0]
  ok(cls.trackWidth === 0.35 && cls.current === 1 && c.changes[0].includes('Breite ab – → 0,35 mm') && c.changes[0].includes('Strom – → 1 A'), `Klasse: ${c.changes[0]}`)
  const n = applyCalc(withCls, { kind: 'net', name: 'VIN' }, { current: 2 })
  ok(rulesOf(n.board).netCurrent?.VIN === 2 && JSON.stringify(rulesOf(n.board).classes) === JSON.stringify(rulesOf(withCls).classes), `Netz: ${n.changes[0]}`)
  const star: Board = { ...base, rules: { ...rulesOf(base), classes: [{ name: 'Alle', nets: ['*'], clearance: 0.2 }] } }
  const nw = applyCalc(star, { kind: 'new', name: 'USB', nets: ['USB_D+', 'USB_D-'] }, { trackWidth: 0.3 })
  const nr = netRules(nw.board)
  ok(rulesOf(nw.board).classes[0].name === 'USB' && nr[3].cls === 'USB' && nr[4].cls === 'USB' && nw.warnings.some(w => /USB_D\+, USB_D- wechseln von Klasse Alle/.test(w)), `neue Klasse oben: ${nw.warnings[0]}`)
  const up = upsertClass(rulesOf(star), { name: 'alle', nets: ['*'], trackWidth: 0.2 })
  ok(up.classes.length === 1 && up.classes[0].name === 'Alle' && up.classes[0].clearance === 0.2 && up.classes[0].trackWidth === 0.2, 'upsertClass ändert die gleichnamige Klasse')
  const low = applyCalc(base, { kind: 'base' }, { clearance: 0.05 })
  ok(rulesOf(low.board).clearance === 0.1 && low.warnings.some(w => /Fertigung verlangt mindestens 0,10 mm/.test(w)), `Grundregel unter der Grenze angehoben: ${low.warnings[0]}`)
  // Abstand nach Spannung (atLeast): nur anheben – ein größerer Abstand, der schon gilt, bleibt
  const keepB = applyCalc(base, { kind: 'base' }, { clearance: 0.1, atLeast: true })
  ok(rulesOf(keepB.board).clearance === 0.15 && !keepB.changes.length && keepB.warnings.some(w => /Abstand bleibt 0,15 mm – die Spannung verlangt nur 0,10 mm/.test(w)), `Grundregel 0,15 mm bleibt bei 12 V: ${keepB.warnings[0]}`)
  ok(rulesOf(applyCalc(base, { kind: 'base' }, { clearance: 0.6, atLeast: true }).board).clearance === 0.6, 'größerer Abstand wird übernommen')
  const wide: Board = { ...base, nets: [...base.nets, 'L', 'N'], rules: { ...rulesOf(base), classes: [{ name: 'Netz', nets: ['L', 'N'], clearance: 0.5, inner: 0.4 }, { name: 'Versorgung', nets: ['+5V'] }] } }
  const kc = applyCalc(wide, { kind: 'class', name: 'Netz' }, { clearance: 0.1, inner: 0.1, atLeast: true })
  const kcl = rulesOf(kc.board).classes[0]
  ok(kcl.clearance === 0.5 && kcl.inner === 0.4 && kc.warnings.filter(w => /bleibt/.test(w)).length === 2, 'Klasse mit 0,5/0,4 mm bleibt bei 0,1 mm aus dem Rechner')
  const kv = applyCalc(wide, { kind: 'class', name: 'Versorgung' }, { clearance: 0.1, atLeast: true })
  ok(rulesOf(kv.board).classes[1].clearance === undefined && /keine Änderung/.test(kv.changes[0]), 'Klasse ohne eigenen Abstand erbt weiter die Grundregel')
  const kn = applyCalc(wide, { kind: 'new', name: 'Netzspannung', nets: ['L', 'N'] }, { clearance: 0.1, atLeast: true })
  ok(rulesOf(kn.board).classes[0].name === 'Netzspannung' && rulesOf(kn.board).classes[0].clearance === 0.5, 'neue Klasse: der bisher größere Abstand ihrer Netze (0,5 mm) bleibt')
  ok(rulesOf(applyCalc(wide, { kind: 'class', name: 'Netz' }, { clearance: 0.3 }).board).classes[0].clearance === 0.3, 'ohne atLeast wird der Wert genau übernommen')
  let threw = ''
  try { applyCalc(base, { kind: 'class', name: 'Gibtsnicht' }, { trackWidth: 0.3 }) } catch (e) { threw = (e as Error).message }
  ok(/gibt es nicht/.test(threw), 'unbekannte Klasse: verständliche Meldung')

  // Kupferflächen werden neu gefüllt, wenn sich der Abstand ändert
  const gnd: Board = { ...emptyBoard('flaeche', 40, 30), nets: ['', 'GND', 'SIG'], tracks: [{ layer: 'F.Cu', a: { x: 10, y: 15 }, b: { x: 30, y: 15 }, w: 0.25, net: 2 }] }
  const poured = refillZones({ ...gnd, pours: [{ ...newPour(gnd, 'F.Cu', 1, gnd.outline[0]), removeIslands: false }] }).board
  const rf = applyCalc(poured, { kind: 'base' }, { clearance: 0.3 })
  const z0 = poured.zones.find(z => z.pour !== undefined), z1 = rf.board.zones.find(z => z.pour !== undefined)
  ok(!!z0 && !!z1 && z0 !== z1 && rf.changes.some(c => /neu gefüllt/.test(c)), 'Abstand geändert: Kupferflächen neu gefüllt')
}

console.log('Leiterbahn ohne Kupferfläche darunter')
{
  // Umkehrung der Ausgleichsformel: Mit der gefundenen Breite muss genau die erlaubte Erwärmung herauskommen
  for (const [I, t, dT] of [[1, 0.035, 10], [10, 0.035, 10], [20, 0.07, 30]]) { const w = widthNoPlane(I, t, dT); ok(near(ipc2152Rise(I, w, t), dT, 1e-6), `${I} A, ${t * 1000} µm, +${dT} K: ${f(w)} mm`) }
  // von Hand: B = (215,3·10²/(1,378·10))^(1/1,15) = 598,7 mil = 15,21 mm
  ok(near(widthNoPlane(10, 0.035, 10), 15.21, 0.01), '10 A auf 35 µm mit 10 K: 15,21 mm (von Hand gerechnet)')
  ok(widthNoPlane(0, 0.035, 10) === 0, 'ohne Strom keine Breite')
  const b = noPlaneBasis(trackCalc({ current: 10, t: 0.035, outer: true }).basis)
  ok(/IPC-2152/.test(b.method) && !b.limits!.some(l => /Kupferfläche auf der Gegenseite/.test(l)) && b.inputs!.some(i => /Kupfer/.test(i.name)), 'Herkunft: IPC-2152, ohne den Vorbehalt der anderen Formel')
}

console.log('Paar ohne eigene Vorgabe für den Längenunterschied')
{
  const b: Board = { ...emptyBoard('p', 40, 30), nets: ['', 'D+', 'D-'] }
  const mk = (v: object) => rulesOf(applyCalc(b, { kind: 'pair', name: 'D', p: 'D+', n: 'D-' }, { pairWidth: 0.2, pairGap: 0.2, ...v }).board).diffPairs![0]
  ok(!('skew' in mk({})), 'der Richtwert wird nicht als eingetragene Grenze gespeichert')
  ok(mk({ skew: 0.1 }).skew === 0.1, 'eine eigene Vorgabe bleibt')
}

console.log('Differenzpaar mit Paarklasse')
{
  const b = setLayerCount(emptyBoard('usb', 40, 30), { n: 4 }).board
  const w = 0.16, gap = 0.127, y2 = 10 + w + gap
  const usb: Board = {
    ...b, nets: ['', 'USB_D+', 'USB_D-'],
    tracks: [{ layer: 'F.Cu', a: { x: 10, y: 10 }, b: { x: 30, y: 10 }, w, net: 1 }, { layer: 'F.Cu', a: { x: 10, y: y2 }, b: { x: 30, y: y2 }, w, net: 2 }],
    rules: { ...rulesOf(b), clearance: 0.15, diffPairs: [{ name: 'USB', p: 'USB_D+', n: 'USB_D-', gap: 0.2, skew: 0.5 }] }
  }
  const pairErr = (x: Board) => runDrc(x).violations.filter(v => v.kind === 'clearance' && /USB_D\+/.test(v.text) && /USB_D-/.test(v.text)).length
  ok(pairErr(usb) > 0, `vorher: Spalt 0,127 mm unter 0,15 mm meldet ${pairErr(usb)} Abstandsfehler`)
  const r = applyCalc(usb, { kind: 'pair', name: 'USB' }, { pairWidth: w, pairGap: gap })
  const rr = rulesOf(r.board), p = rr.diffPairs?.find(x => x.name === 'USB')
  ok(!!p && p.width === 0.16 && p.gap === 0.127 && p.skew === 0.5 && rr.diffPairs!.length === 1, 'Paar: Breite 0,16, Spalt 0,127, Längenunterschied bleibt 0,5')
  ok(rr.classes[0].name === 'Paar USB' && rr.classes[0].inner === 0.127 && rr.classes[0].trackWidth === 0.16 && rr.classes[0].nets.join() === 'USB_D+,USB_D-', 'Klasse „Paar USB" oben: Abstand im Paar 0,127, Breite ab 0,16')
  ok(pairErr(r.board) === 0, 'nachher: kein Abstandsfehler zwischen D+ und D−')
  ok(r.changes.some(c => /sonst meldet die Regelprüfung/.test(c)), `Vorschau: ${r.changes.join(' · ')}`)
  const d = drcDelta(usb, r.board)
  ok(d.after < d.before && /weniger/.test(d.text), `Regelprüfung vorher/nachher: ${d.text}`)
  const rm = removePair(r.board, 'USB')
  ok(!rulesOf(rm.board).diffPairs?.length && !rulesOf(rm.board).classes.some(c => c.name === 'Paar USB'), 'Paar entfernen nimmt die Paarklasse mit')
  // vorher in einer anderen Klasse: deren Abstand bleibt
  const inCls: Board = { ...usb, rules: { ...usb.rules!, classes: [{ name: 'Daten', nets: ['USB*'], clearance: 0.2 }] } }
  const r2 = applyCalc(inCls, { kind: 'pair', name: 'USB' }, { pairWidth: w, pairGap: gap })
  ok(rulesOf(r2.board).classes[0].clearance === 0.2 && r2.warnings.some(x => /Klasse Daten/.test(x)), 'Netze aus Klasse Daten: Abstand 0,2 wird übernommen, Hinweis nennt die Klasse')
  // Farbe der bisherigen Klasse geht mit – die Netze sollen im Layout nicht plötzlich farblos werden
  const colored: Board = { ...usb, rules: { ...usb.rules!, classes: [{ name: 'Daten', nets: ['USB*'], clearance: 0.2, color: '#3b82f6' }] } }
  const r3 = applyCalc(colored, { kind: 'pair', name: 'USB' }, { pairWidth: w, pairGap: gap })
  const c3 = rulesOf(r3.board).classes.find(c => c.name === 'Paar USB'), nr3 = netRules(r3.board)
  ok(c3?.color === '#3b82f6' && nr3[1].color === '#3b82f6' && nr3[2].color === '#3b82f6', `Klassenfarbe geht auf „Paar USB" über: ${c3?.color}, Netze ${nr3[1].color}/${nr3[2].color}`)
  // eigene Farbe der Paarklasse bleibt beim zweiten Übernehmen stehen
  const own: Board = { ...r3.board, rules: { ...rulesOf(r3.board), classes: rulesOf(r3.board).classes.map(c => c.name === 'Paar USB' ? { ...c, color: '#ef4444' } : c) } }
  const r4 = applyCalc(own, { kind: 'pair', name: 'USB' }, { pairWidth: 0.18, pairGap: gap })
  ok(rulesOf(r4.board).classes.find(c => c.name === 'Paar USB')?.color === '#ef4444', 'eigene Farbe der Paarklasse bleibt beim erneuten Übernehmen')
}

console.log('MCP-Sitzung (ohne Bibliothek)')
{
  const s = new Session()
  const t = s.calcTrace({ current: 1 })
  ok(near(t.width_mm, 0.30, 0.01) && t.rule_width_mm === 0.35 && t.via.vias_needed === 1, `calc_trace ohne Projekt: ${t.width_mm} mm → ${t.rule_width_mm} mm`)
  const z = s.calcImpedance({ target_ohm: 50, height: 0.2104, er: 4.4 })
  ok(near(z.width_mm, 0.372, 0.002) && z.structure === 'microstrip', `calc_impedance ohne Projekt: ${z.width_mm} mm`)
  let msg = ''
  try { s.calcImpedance({ layer: 'F.Cu', target_ohm: 50 }) } catch (e) { msg = (e as Error).message }
  ok(/Projekt/.test(msg), 'layer ohne Projekt: Meldung nennt das Projekt')
  // ohne layer fehlt der Lack – das muss dabeistehen, ebenso Spanne und Annahmen
  ok(z.range_ohm![0] < 50 && z.range_ohm![1] > 50 && z.limits!.some(l => /Ohne Lötstopplack/.test(l)) && z.assumptions.length > 2 && !('source' in z), `calc_impedance nennt Spanne ${z.range_ohm!.join(' bis ')} Ω, Annahmen und Grenzen`)
  ok(s.calcImpedance({ width: 0.372, height: 0.2104, er: 4.4, coplanar_gap: 0.15 }).ohm < 49, 'Masse daneben senkt den Wert')
  const wide = s.calcTrace({ current: 10 })
  ok(near(wide.rise_without_plane_k, 23.7, 0.5) && /24 K warm statt 10 K/.test(wide.note), `calc_trace 10 A: ohne Fläche ${wide.rise_without_plane_k} K, mit Warnung`)
  const c = s.calcClearance({ volts: 230, ac: true })
  ok(c.outer === 2.5 && c.inner === 0.25 && c.mains.length > 0, 'calc_clearance 230 V: außen 2,5, innen 0,25, Netzhinweis')
  const e = s.calcResistors({ value: '4k7', series: 'E12' }) as { nearest_ohm: number }
  const dv = s.calcResistors({ vin: 5, vout: 3.3 }) as { hits: { r1_ohm: number; r2_ohm: number }[] }
  ok(e.nearest_ohm === 4700 && dv.hits[0].r1_ohm === 4700 && dv.hits[0].r2_ohm === 9100, 'calc_resistors: Normwert und Teiler')
  s.newProject({ name: 'Rechner', layers: 4 })
  const st = s.setStackup({ id: 'JLC04161H-3313' }) as { changes: string[] }
  ok(s.getRules().stackup.id === 'JLC04161H-3313' && !s.getRules().stackup.assumed && st.changes.some(x => /15,2 µm/.test(x)), 'set_stackup → get_rules zeigt den Aufbau')
  const pv = s.setStackup({ id: 'JLC04161H-1080', preview: true }) as { applied: boolean }
  ok(!pv.applied && s.getRules().stackup.id === 'JLC04161H-3313', 'set_stackup mit preview ändert nichts')
  const zi = s.calcImpedance({ layer: 'top', target_ohm: 90, differential: true, gap: 0.127 })
  // mit Lötstopplack und Ätzprofil aus lineGeometry; ohne beides wären es 0,157 mm
  ok(near(zi.width_mm, 0.132, 0.002) && near(zi.common_ohm, 31.3, 0.3) && zi.stackup?.id === 'JLC04161H-3313', `calc_impedance mit Lage: USB 90 Ω → ${zi.width_mm} mm`)
  s.setDiffPair({ name: 'USB', p: 'USB_D+', n: 'USB_D-', width: 0.16, gap: 0.127 })
  const rules = s.getRules().rules
  ok(rules.diffPairs?.[0]?.width === 0.16 && rules.diffPairs[0].gap === 0.127 && rules.classes[0].name === 'Paar USB' && rules.classes[0].inner === 0.127, 'set_diff_pair: Paar und Klasse „Paar USB"')
  s.setNetClass({ name: 'Motor', nets: ['VM*'], current: 2, via_drill: 0.4 })
  const m = s.getRules().rules.classes.find(x => x.name === 'Motor')
  ok(m?.current === 2 && m.viaDrill === 0.4, 'set_net_class speichert Strom und Via-Bohrung')
  // set_net_current: wie „Netz: nur Strom eintragen" im Rechner
  const nc = s.setNetCurrent({ net: 'VIN', current: 2 }) as { net_current: Record<string, number>; warnings?: string[] }
  ok(s.getRules().rules.netCurrent?.VIN === 2 && nc.net_current.VIN === 2 && !!nc.warnings?.some(w => /VIN gibt es/.test(w)), 'set_net_current trägt 2 A an VIN ein (Hinweis: Netz fehlt noch)')
  s.setNetCurrent({ net: 'vin' })
  let gone = ''
  try { s.setNetCurrent({ net: 'VIN' }) } catch (e) { gone = (e as Error).message }
  ok(s.getRules().rules.netCurrent === undefined && /kein Strom eingetragen/.test(gone), 'ohne current wird der Eintrag gelöscht; zweimal löschen meldet es')
  // calc_trace wie der Rechner: auf 2 Lagen gibt es kein innen, ohne Projekt innen 17,5 µm
  const t0 = new Session().calcTrace({ current: 2, inner: true })
  ok(t0.layer === 'innen' && t0.copper_um === 17.5 && t0.rule_width_mm === 4.1, `calc_trace ohne Projekt, innen: ${t0.copper_um} µm → ${t0.rule_width_mm} mm`)
  const s2 = new Session()
  s2.newProject({ name: 'Zwei', layers: 2 })
  const t2 = s2.calcTrace({ current: 2, inner: true })
  ok(t2.layer === 'außen' && near(t2.width_mm, 0.7814, 0.0005) && t2.rule_width_mm === 0.8 && 'layer_note' in t2, `calc_trace auf 2 Lagen mit inner: außen ${t2.width_mm} mm (wie der Rechner)`)
}

console.log(failed ? `\n${failed} FEHLER` : '\nRechner: alles in Ordnung')
process.exit(failed ? 1 : 0)
