// Sauber bauen: 45°-Raster, Via-Prüfung, Anbinden an Flächen, Verlegen in Reihenfolge, Demo ohne Fehler
//   npx tsx tests/clean.ts
import { importBoard } from '../src/core/importBoard'
import { demoKicadPcb } from '../src/core/demo'
import { runDrc } from '../src/core/drc'
import { angleOff } from '../src/core/geom'
import { moveItems } from '../src/core/edit/edit'
import { checkLayout } from '../src/core/edit/copper'
import { fanoutPads, viaFits } from '../src/core/edit/pathfind'
import { routeAll } from '../src/core/edit/routeAll'
import { refillZones } from '../src/core/edit/pour'
import { netRules } from '../src/core/rules'
import type { Board } from '../src/core/model'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const kinds = (b: Board, sev?: 'error' | 'warn') => { const m: Record<string, number> = {}; for (const v of runDrc(b).violations) if (!sev || v.severity === sev) m[v.kind] = (m[v.kind] ?? 0) + 1; return m }
const allOcti = (b: Board) => b.tracks.every(t => t.m || angleOff(t.a, t.b) <= 0.5)

console.log('Demo-Platine')
const demo = importBoard('Demo.kicad_pcb', new TextEncoder().encode(demoKicadPcb()))
const dk = kinds(demo)
console.log('   Regelprüfung:', JSON.stringify(dk))
ok(Object.keys(dk).length === 0, 'Demo: keine Fehler und keine Hinweise')
ok(allOcti(demo), 'Demo: alle Leiterbahnen waagerecht, senkrecht oder 45°')
ok(demo.tracks.length > 150 && demo.vias.length > 20, `Demo vollständig verlegt (${demo.tracks.length} Stücke, ${demo.vias.length} Vias)`)

console.log('45°-Raster')
const pcb = (extra: string) => `(kicad_pcb (version 20221018) (generator test) (general (thickness 1.6)) (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (44 "Edge.Cuts" user))
  (net 0 "") (net 1 "A") (net 2 "B")
  (footprint "T:P" (layer "F.Cu") (at 5 10) (property "Reference" "J1") (property "Value" "x") (attr smd) (pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu" "F.Paste" "F.Mask") (net 1 "A")))
  (footprint "T:P" (layer "F.Cu") (at 25 10) (property "Reference" "J2") (property "Value" "x") (attr smd) (pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu" "F.Paste" "F.Mask") (net 1 "A")))
  ${extra}
  (gr_rect (start 0 0) (end 30 20) (stroke (width 0.1) (type default)) (fill none) (layer "Edge.Cuts")))`
const skew = importBoard('s.kicad_pcb', new TextEncoder().encode(pcb('(segment (start 5 10) (end 25 13) (width 0.25) (layer "F.Cu") (net 1))')))
const sw = runDrc(skew).violations.filter(v => v.kind === 'angle')
ok(sw.length === 1 && sw[0].severity === 'warn' && /nicht waagerecht, senkrecht oder 45°/.test(sw[0].text), 'schräge Leiterbahn wird als Hinweis gemeldet: ' + (sw[0]?.text ?? '–'))
ok(!runDrc({ ...skew, rules: { ...runDrc(skew).rules, anyAngle: true } }).violations.some(v => v.kind === 'angle'), '„Beliebige Winkel zulassen" schaltet den Hinweis ab')
const straight = importBoard('g.kicad_pcb', new TextEncoder().encode(pcb('(segment (start 5 10) (end 25 10) (width 0.25) (layer "F.Cu") (net 1))')))
const moved = moveItems(straight, [{ k: 'fp', i: 1 }], { x: 0, y: 3 })
ok(moved.tracks.length === 2 && allOcti(moved), `Bauteil verschoben: gedehnte Bahn bekommt einen 45°-Knick (${moved.tracks.length} Stücke)`)
ok(checkLayout(moved).airwires.length === 0, 'nach dem Verschieben weiter verbunden')
ok(Math.abs(moved.tracks[0].b.y - 10) < 1e-6 || Math.abs(moved.tracks[0].a.y - 10) < 1e-6, 'vom festen Ende aus läuft die Bahn in der alten Richtung weiter')
const loose = moveItems(straight, [{ k: 'fp', i: 1 }], { x: 0, y: 3 }, true)
ok(loose.tracks.length === 1, 'mit beliebigen Winkeln wird nur gedehnt')

console.log('Via-Prüfung')
const wall = importBoard('w.kicad_pcb', new TextEncoder().encode(pcb('(segment (start 15 2) (end 15 18) (width 0.5) (layer "F.Cu") (net 2))')))
ok(!viaFits(wall, { x: 15.3, y: 10 }, 1, { d: 0.6, drill: 0.3 }).ok, 'Via auf fremder Leiterbahn abgelehnt: ' + viaFits(wall, { x: 15.3, y: 10 }, 1, { d: 0.6, drill: 0.3 }).why)
ok(viaFits(wall, { x: 10, y: 10 }, 1, { d: 0.6, drill: 0.3 }).ok, 'Via im Freien passt')
ok(!viaFits(wall, { x: 0.2, y: 10 }, 1, { d: 0.6, drill: 0.3 }).ok, 'Via an der Platinenkante abgelehnt')
ok(/eigenen Pad/.test(viaFits(wall, { x: 5, y: 10 }, 1, { d: 0.6, drill: 0.3 }).why ?? ''), 'Via im eigenen Pad: Hinweis, daneben zu setzen')

console.log('Anbinden und Verlegen (Demo ohne Leiterbahnen)')
const bare = importBoard('bare.kicad_pcb', new TextEncoder().encode(demoKicadPcb(true)))
const empty = refillZones({ ...bare, tracks: [], vias: [] }).board
const gnd = bare.nets.indexOf('GND')
const fan = fanoutPads(empty, gnd, { w: 0.4, via: { d: 0.6, drill: 0.3 } })
const fanErr = kinds(refillZones(fan.board).board, 'error')
console.log(`   ${fan.added} Pads angebunden, ohne Platz: ${fan.failed.length}`)
ok(fan.added > 15 && fan.failed.length === 0, 'alle Masse-Pads über ein Via an die Fläche angebunden')
ok(!fanErr.short && !fanErr.clearance && !fanErr.holeCu && !fanErr.holes, 'Anbinden erzeugt keine Kurzschlüsse und Abstandsfehler')
ok(allOcti(fan.board), 'Zuleitungen im 45°-Raster')
ok(fanoutPads(fan.board, gnd, { w: 0.4, via: { d: 0.6, drill: 0.3 } }).added === 0, 'zweiter Aufruf ändert nichts')
const nr = netRules(bare)
const all = routeAll({ ...bare, tracks: [], vias: [] }, { width: n => nr[n].trackWidth, via: { d: 0.6, drill: 0.3 }, passes: 4 })
const ae = kinds(all.board, 'error')
console.log(`   Alle verlegen: ${all.open} offen, ${all.passes} Durchgänge, ${all.fanout} angebunden, ${all.ms} ms; Fehler ${JSON.stringify(ae)}`)
ok(all.open === 0 && Object.keys(ae).length === 0, 'Alle Netze verlegen: nichts offen, keine Fehler')
ok(allOcti(all.board), 'Alle Netze verlegen: nur 0°, 45° und 90°')

console.log(failed ? `\n${failed} FEHLER` : '\nalles ok')
process.exit(failed ? 1 : 0)
