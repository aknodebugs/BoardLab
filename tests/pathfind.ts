// Wegsuche prüfen (Hindernissen ausweichen, ein Netz fertig verlegen):  npx tsx tests/pathfind.ts [Platinen ...]
import { readFileSync, existsSync } from 'node:fs'
import { basename } from 'node:path'
import { importBoard } from '../src/core/importBoard'
import { autoRouteNet, buildRouteGrid, findPath, pathTracks, routeAround, segmentFree } from '../src/core/edit/pathfind'
import { checkLayout } from '../src/core/edit/copper'
import { refillZones } from '../src/core/edit/pour'
import { runDrc } from '../src/core/drc'
import { usualVia, usualWidth } from '../src/core/edit/edit'
import { routeRules } from '../src/core/export/dsn'
import type { Board, Vec2 } from '../src/core/model'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const octi = (pts: Vec2[]) => pts.slice(1).every((p, i) => { const dx = Math.abs(p.x - pts[i].x), dy = Math.abs(p.y - pts[i].y); return dx < 1e-4 || dy < 1e-4 || Math.abs(dx - dy) < 2e-4 })
const errs = (b: Board) => { const m: Record<string, number> = {}; for (const v of runDrc(b).violations) if (v.severity === 'error') m[v.kind] = (m[v.kind] ?? 0) + 1; return m }
const noNew = (a: Record<string, number>, b: Record<string, number>) => Object.keys(b).every(k => (b[k] ?? 0) <= (a[k] ?? 0))

console.log('Kleine Platine: Hindernis umgehen')
const pad = (num: string, x: number, y: number, net: number, name: string) => `(pad "${num}" smd rect (at ${x} ${y}) (size 1 1) (layers "F.Cu" "F.Paste" "F.Mask") (net ${net} "${name}"))`
const pcb = (wall: string) => `(kicad_pcb (version 20221018) (generator test) (general (thickness 1.6)) (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (44 "Edge.Cuts" user))
  (net 0 "") (net 1 "A") (net 2 "W")
  (footprint "T:P" (layer "F.Cu") (at 0 0) (property "Reference" "J1") (property "Value" "x") (attr smd) ${pad('1', 5, 8, 1, 'A')} ${pad('2', 25, 8, 1, 'A')} ${pad('3', 15, 18.5, 2, 'W')})
  ${wall}
  (gr_rect (start 0 0) (end 30 20) (stroke (width 0.1) (type default)) (fill none) (layer "Edge.Cuts")))`
const wallPart = importBoard('a.kicad_pcb', new TextEncoder().encode(pcb('(segment (start 15 3) (end 15 18.5) (width 0.5) (layer "F.Cu") (net 2))')))
const A = { x: 5, y: 8 }, B = { x: 25, y: 8 }
{
  const g = buildRouteGrid(wallPart, 1, 0.25, { d: 0.6, drill: 0.3 })
  ok(!segmentFree(g, 'F.Cu', A, B) && segmentFree(g, 'B.Cu', A, B), 'gerader Weg oben gesperrt, unten frei')
  const r = routeAround(g, 'F.Cu', A, B, false)
  ok(r.detour && !r.blocked && r.pts.length >= 4 && octi(r.pts), `Umweg gefunden: ${r.pts.length} Punkte, nur 0°/45°/90°`)
  ok(Math.abs(r.pts[0].x - 5) < 1e-9 && Math.abs(r.pts[r.pts.length - 1].x - 25) < 1e-9 && r.pts.length <= 8, 'beginnt und endet genau auf den Pads, wenige Knicke')
  const nb = { ...wallPart, tracks: [...wallPart.tracks, ...pathTracks(r.pts, 'F.Cu', 0.25, 1)] }
  const c = checkLayout(nb, 0.15)
  ok(c.clashes.length === 0 && c.airwires.filter(a => a.net === 1).length === 0, 'Umweg hält den Abstand und schließt das Netz')
  const len = r.pts.slice(1).reduce((s, p, i) => s + Math.hypot(p.x - r.pts[i].x, p.y - r.pts[i].y), 0)
  ok(len > 20 && len < 34, `Umweg ist kurz (${len.toFixed(1)} mm statt 20 mm gerade)`)
  const free = routeAround(buildRouteGrid(wallPart, 1, 0.25), 'B.Cu', A, B, false)
  ok(!free.detour && free.pts.length === 3, 'freier Weg bleibt der gewohnte Knick')
}
{
  const full = importBoard('b.kicad_pcb', new TextEncoder().encode(pcb('(segment (start 15 0.5) (end 15 19.5) (width 0.5) (layer "F.Cu") (net 2))')))
  const g = buildRouteGrid(full, 1, 0.25, { d: 0.6, drill: 0.3 })
  ok(routeAround(g, 'F.Cu', A, B, false).blocked, 'durchgehende Sperre: auf der Lage kein Weg')
  const f = findPath(g, A, ['F.Cu'], B, ['F.Cu'], { vias: true })
  ok(!!f && f.vias.length === 2 && f.runs.length === 3 && f.runs[1].layer === 'B.Cu' && f.runs.every(r => octi(r.pts)), 'mit Vias: unten durch und wieder hoch')
  const r = autoRouteNet(full, 1, { w: 0.25, via: { d: 0.6, drill: 0.3 } })
  ok(r.routed === 1 && r.open === 0 && r.vias === 2, `Netz fertig verlegt (${r.tracks} Stücke, ${r.vias} Vias, ${r.ms} ms)`)
  ok(Object.keys(errs(r.board)).length === 0, 'Regelprüfung ohne Fehler: ' + JSON.stringify(errs(r.board)))
  ok(autoRouteNet(full, 1, { w: 0.25, via: { d: 0.6, drill: 0.3 }, vias: false }).open === 1, 'ohne Vias bleibt die Verbindung offen')
}

console.log('Überlappende Pads desselben Netzes im selben Bauteil (USB-C: VBUS/GND doppelt)')
{
  // wie die USB-C-Buchse: A4/B9 und B4/A9 liegen ineinander (gleiches Netz, gleiches Bauteil), dazu ein Pad, das sich nur berührt,
  // und ein entferntes Pad desselben Netzes
  const p = (num: string, x: number, y: number, sx: number, net: number, name: string) => `(pad "${num}" smd rect (at ${x} ${y}) (size ${sx} 1) (layers "F.Cu" "F.Paste" "F.Mask") (net ${net} "${name}"))`
  const src = `(kicad_pcb (version 20221018) (generator test) (general (thickness 1.6)) (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (44 "Edge.Cuts" user))
  (net 0 "") (net 1 "VBUS")
  (footprint "Connector_USB:USB_C" (layer "F.Cu") (at 0 0) (property "Reference" "J1") (property "Value" "USB_C") (attr smd)
    ${p('A4', 5, 5, 0.6, 1, 'VBUS')} ${p('B9', 5, 5, 0.6, 1, 'VBUS')} ${p('B4', 5.4, 5, 0.6, 1, 'VBUS')} ${p('A9', 6, 5, 0.6, 1, 'VBUS')})
  (footprint "T:P" (layer "F.Cu") (at 0 0) (property "Reference" "C1") (property "Value" "x") (attr smd) ${p('1', 20, 12, 1, 1, 'VBUS')})
  (gr_rect (start 0 0) (end 30 20) (stroke (width 0.1) (type default)) (fill none) (layer "Edge.Cuts")))`
  const b = importBoard('usbc.kicad_pcb', new TextEncoder().encode(src))
  const aw = checkLayout(b).airwires.filter(a => a.net === 1)
  ok(aw.length === 1 && aw.every(a => Math.hypot(a.a.x - a.b.x, a.a.y - a.b.y) > 1), `überlappende/berührende Pads gelten als verbunden: ${aw.length} Luftlinie(n), keine ohne Länge`)
  const drcOpen = runDrc(b).violations.filter(v => v.kind === 'open').length
  ok(drcOpen === aw.length, `DRC 'open' (${drcOpen}) und checkLayout (${aw.length}) stimmen überein`)
  const r = autoRouteNet(b, 1, { w: 0.25, via: { d: 0.6, drill: 0.3 } })
  ok(r.open === 0 && r.routed === 1, `Netz verlegt (routed ${r.routed}, offen ${r.open}, ${r.ms} ms)`)
  ok(runDrc(r.board).violations.filter(v => v.kind === 'open').length === 0 && checkLayout(r.board).airwires.length === 0, 'danach weder DRC noch checkLayout offen')
  // Pads verschiedener Netze im selben Bauteil bleiben außen vor (Abstand legt das Bauteil fest): kein Kurzschluss gemeldet
  const two = importBoard('usbc2.kicad_pcb', new TextEncoder().encode(src.replace(`${p('A9', 6, 5, 0.6, 1, 'VBUS')}`, `${p('A9', 5.4, 5, 0.6, 2, 'CC')}`).replace('(net 1 "VBUS")', '(net 1 "VBUS") (net 2 "CC")')))
  ok(checkLayout(two).clashes.length === 0, 'fremde Netze im selben Bauteil: weiterhin keine Abstandsmeldung')
  // Luftlinie ohne Lösung (Pads auf verschiedenen Lagen am selben Punkt, ohne Vias): wird einmal versucht, dann übersprungen
  const lay = importBoard('lay.kicad_pcb', new TextEncoder().encode(src.replace(`${p('B9', 5, 5, 0.6, 1, 'VBUS')}`, `(pad "B9" smd rect (at 5 5) (size 0.6 1) (layers "B.Cu" "B.Paste" "B.Mask") (net 1 "VBUS"))`)))
  const rl = autoRouteNet(lay, 1, { w: 0.25, via: { d: 0.6, drill: 0.3 }, vias: false })
  ok(rl.open === 1 && rl.ms < 3000, `nicht verlegbare Luftlinie bremst nicht (offen ${rl.open}, ${rl.ms} ms)`)
}

// Echte Platinen: je Netz die Verdrahtung wegnehmen, neu verlegen lassen, mit dem Original vergleichen
for (const file of process.argv.slice(2)) {
  if (!existsSync(file)) continue
  const full = importBoard(basename(file), new Uint8Array(readFileSync(file)))
  console.log(`${basename(file)}: ${full.nets.length - 1} Netze`)
  const before = errs(full), rules = routeRules(full), via = usualVia(full)
  const pourNets = new Set((full.pours ?? []).map(p => p.net))
  const nets = full.nets.map((_, i) => i).filter(i => i > 0 && !pourNets.has(i) && full.tracks.some(t => t.net === i))
  let done = 0, part = 0, bad = 0, ms = 0, tried = 0
  for (const n of nets.slice(0, 40)) {
    const w = usualWidth(full, n)
    let b: Board = { ...full, tracks: full.tracks.filter(t => t.net !== n), vias: full.vias.filter(v => v.net !== n), zones: full.zones.filter(z => !z.tear) }
    if (b.pours?.length) b = refillZones(b).board
    const openBefore = checkLayout(b).airwires.filter(a => a.net === n).length
    if (!openBefore) continue
    tried++
    const r = autoRouteNet(b, n, { w, via: { d: Math.max(via.d, rules.viaDia), drill: Math.max(via.drill, rules.viaDrill) } })
    ms += r.ms
    const out = b.pours?.length ? refillZones(r.board).board : r.board
    const e = errs(out); delete e.open
    const eb = { ...before }; delete eb.open
    if (!noNew(eb, e)) { bad++; console.log(`   ${full.nets[n]}: neue Regelverstöße ${JSON.stringify(e)} (vorher ${JSON.stringify(eb)})`) }
    if (r.open === 0) done++; else part++
  }
  console.log(`   ${tried} Netze neu verlegt: ${done} vollständig, ${part} mit offenen Resten, ${bad} mit neuen Regelverstößen, zusammen ${(ms / 1000).toFixed(1)} s`)
  ok(bad === 0, 'kein Netz erzeugt neue Regelverstöße')
  ok(done >= tried * 0.6, `mindestens 60 % der Netze vollständig (${done}/${tried})`)
}
console.log(failed ? `\n${failed} FEHLER` : '\nWegsuche: alles in Ordnung')
process.exit(failed ? 1 : 0)
