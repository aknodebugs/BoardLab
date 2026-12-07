// Verschränkte Pads (USB-C: D− D+ D− D+ in einer Reihe) und Luftlinien zwischen eingeschlossenen Pads:
//   npx tsx tests/interleaved.ts
// Früher verband routeAll D− direkt vor der Reihe und schloss das D+-Pad dazwischen ein – USB_DP blieb offen. Jetzt
// bekommt D+ vorher Stichleitung und Via (Dog-Bone, versetzt), und autoRouteNet probiert andere Punkte desselben
// Kupferstücks, wenn die Luftlinie zwischen zwei eingeschlossenen Pads liegt.
import { importBoard } from '../src/core/importBoard'
import { checkLayout } from '../src/core/edit/copper'
import { dropUnusedBones, escapeInterleaved } from '../src/core/edit/pathfind'
import { rulesOf } from '../src/core/rules'
import { routeAll } from '../src/core/edit/routeAll'
import { runDrc } from '../src/core/drc'
import { angleOff } from '../src/core/geom'
import type { Board } from '../src/core/model'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const VIA = { d: 0.6, drill: 0.3 }

// Buchse links (Mitte 3/15), Reihe senkrecht bei x = 7, Teilung 0,5 mm wie A5–B5 am HRO TYPE-C-31-M-12
const pcb = (rowNets: [string, number][], layers = 2, rot = 0) => {
  const pads = rowNets.map(([name, net], i) => `(pad "${i + 1}" smd rect (at 4 ${(-1.5 + i * 0.5).toFixed(2)}${rot ? ' ' + rot : ''}) (size 1.45 0.3) (layers "F.Cu" "F.Paste" "F.Mask") (net ${net} "${name}"))`).join(' ')
  return `(kicad_pcb (version 20221018) (generator test) (general (thickness 1.6)) (layers (0 "F.Cu" signal) ${layers > 1 ? '(31 "B.Cu" signal)' : ''} (44 "Edge.Cuts" user))
  (net 0 "") (net 1 "DM") (net 2 "DP") (net 3 "CC")
  (footprint "T:USB" (layer "F.Cu") (at 3 15${rot ? ' ' + rot : ''}) (property "Reference" "J1") (property "Value" "x") (attr smd) ${pads})
  (footprint "T:R" (layer "F.Cu") (at 24 15) (property "Reference" "U1") (property "Value" "x") (attr smd)
    (pad "1" smd rect (at 0 -2) (size 0.8 0.8) (layers "F.Cu" "F.Paste" "F.Mask") (net 1 "DM"))
    (pad "2" smd rect (at 0 2) (size 0.8 0.8) (layers "F.Cu" "F.Paste" "F.Mask") (net 2 "DP")))
  (gr_rect (start 0 5) (end 30 25) (stroke (width 0.1) (type default)) (fill none) (layer "Edge.Cuts")))`
}
const load = (rowNets: [string, number][], layers = 2, rot = 0) => importBoard('u.kicad_pcb', new TextEncoder().encode(pcb(rowNets, layers, rot)))
const errs = (b: Board) => { const m: Record<string, number> = {}; for (const v of runDrc(b).violations) if (v.severity === 'error') m[v.kind] = (m[v.kind] ?? 0) + 1; return m }
const octi = (b: Board) => b.tracks.every(t => t.m || angleOff(t.a, t.b) <= 0.5)
const usb: [string, number][] = [['CC', 3], ['DM', 1], ['DP', 2], ['DM', 1], ['DP', 2], ['', 0]]

console.log('Dog-Bone für das eingeschlossene Netz')
{
  const b = load(usb), DP = b.nets.indexOf('DP'), DM = b.nets.indexOf('DM')
  const r = escapeInterleaved(b, [DM, DP], { width: () => 0.15, via: VIA })
  const v = r.board.vias.filter(x => x.net === DP).sort((p, q) => p.at.y - q.at.y)
  console.log(`   Vias ${v.map(x => `${x.at.x.toFixed(2)}/${x.at.y.toFixed(2)}`).join(', ')}`)
  ok(r.added === 2 && v.length === 2 && !r.board.vias.some(x => x.net === DM), 'beide D+-Pads bekommen Stichleitung und Via, D− keines (je Paar nur ein Netz)')
  ok(v.every(x => x.at.x > 7.725 + 0.15), 'Vias vor der Reihe, außerhalb der Pads')
  ok(v.length === 2 && Math.abs(v[0].at.x - v[1].at.x) > 0.9, 'versetzt: das zweite Via sitzt weiter draußen, D− passt dazwischen')
  ok(Object.keys(errs(r.board)).filter(k => k !== 'open').length === 0 && octi(r.board), 'Stichleitungen und Vias ohne Regelfehler, gerade')
  ok(escapeInterleaved(r.board, [DM, DP], { width: () => 0.15, via: VIA }).added === 0, 'zweiter Aufruf ändert nichts')
  ok(escapeInterleaved(b, [DP], { width: () => 0.15, via: VIA }).added === 0, 'D− wird gar nicht verlegt: kein Dog-Bone nötig')
  const plain = load([['CC', 3], ['DM', 1], ['DM', 1], ['DP', 2], ['DP', 2], ['', 0]])
  ok(escapeInterleaved(plain, [1, 2], { width: () => 0.15, via: VIA }).added === 0, 'nicht verschränkt (D− D− D+ D+): nichts')
  ok(escapeInterleaved(load(usb, 1), [1, 2], { width: () => 0.15, via: VIA }).added === 0, 'eine Lage: kein Via möglich, nichts')
}

console.log('Grenzen: gedreht, schon verlegt, Netzklasse, Aufräumen')
{
  ok(escapeInterleaved(load(usb, 2, 30), [1, 2], { width: () => 0.15, via: VIA }).added === 0, 'um 30° gedrehte Buchse: keine schrägen Stichleitungen')
  ok(escapeInterleaved(load(usb, 2, 90), [1, 2], { width: () => 0.15, via: VIA }).added === 2, 'um 90° gedreht: wie ungedreht')
  const b = load(usb), DP = b.nets.indexOf('DP')
  const pad = b.footprints[0].pads.find(p => p.net === DP)!
  const routed = { ...b, tracks: [{ layer: 'F.Cu', a: pad.at, b: { x: pad.at.x + 3, y: pad.at.y }, w: 0.15, net: DP }] } as Board
  const ru = escapeInterleaved(routed, [1, 2], { width: () => 0.15, via: VIA })
  ok(!ru.bones.some(x => x.net === DP), 'an einem D+-Pad hängt schon eine Bahn: an D+ nichts dazubauen')
  const DM = b.nets.indexOf('DM'), pm = b.footprints[0].pads.find(p => p.net === DM)!
  const both = { ...routed, tracks: [...routed.tracks, { layer: 'F.Cu', a: pm.at, b: { x: pm.at.x + 3, y: pm.at.y }, w: 0.15, net: DM }] } as Board
  ok(escapeInterleaved(both, [1, 2], { width: () => 0.15, via: VIA }).added === 0, 'beide Netze schon angefangen: nichts')
  // Netzklasse 0,3 mm über der Mindestbreite 0,1: Stichleitung breit, nur am Pad eingeschnürt – kein Breitenfehler
  const cls = { ...b, rules: { ...rulesOf(b), trackWidth: 0.1, classes: [{ name: 'USB', nets: ['DP', 'DM'], trackWidth: 0.3 }] } } as Board
  const e = escapeInterleaved(cls, [1, 2], { width: () => 0.3, via: VIA })
  ok(e.added === 2 && !runDrc(e.board).violations.some(v => v.kind === 'width'), 'Netzklasse 0,3 mm: Stichleitungen ohne Breitenfehler')
  // ungenutzte Dog-Bones (am Via hängt nur die eigene Stichleitung) kommen weg
  const d = dropUnusedBones(e.board, e.bones)
  ok(d.vias.length === 0 && d.tracks.length === 0, 'ungenutzte Dog-Bones: Via und Stichleitung wieder weg')
  const kept = dropUnusedBones({ ...e.board, tracks: [...e.board.tracks, { layer: 'B.Cu', a: e.bones[0].via, b: e.bones[1].via, w: 0.15, net: DP }] } as Board, e.bones)
  ok(kept.vias.length === 2, 'verbundene Dog-Bones bleiben')
  // Bahn unten, die in Verlängerung der Stichleitung weiterläuft: Sie ist keine Stichleitung, das Via bleibt
  const v0 = e.bones[0].via, line = { layer: 'B.Cu', a: v0, b: { x: v0.x + 5, y: v0.y }, w: 0.15, net: DP }
  const go = dropUnusedBones({ ...e.board, tracks: [...e.board.tracks, line] } as Board, e.bones)
  ok(go.vias.some(v => Math.abs(v.at.x - v0.x) < 1e-6 && Math.abs(v.at.y - v0.y) < 1e-6) && go.tracks.some(t => t.layer === 'B.Cu'), 'Bahn in Verlängerung der Stichleitung: Via bleibt')
  // Router-Bahn, die am Pad auf derselben Strecke wie die Stichleitung beginnt und dann abbiegt: bleibt stehen
  const p0 = e.bones[0].pad, mine = { layer: 'F.Cu', a: p0, b: { x: p0.x + 0.85, y: p0.y }, w: 0.15, net: DP }
  const keepRouter = dropUnusedBones({ ...e.board, tracks: [...e.board.tracks, mine] } as Board, e.bones)
  ok(keepRouter.tracks.some(t => t === mine) && keepRouter.vias.length === 0, 'Router-Bahn auf der Strecke der Stichleitung bleibt, ungenutzte Vias gehen')
  // am Via geht es nur auf derselben Lage weiter: Via weg, Stichleitung bleibt als Bahn
  const cont = { layer: 'F.Cu', a: v0, b: { x: v0.x + 1, y: v0.y - 1 }, w: 0.15, net: DP }
  const flat = dropUnusedBones({ ...e.board, tracks: [...e.board.tracks, cont] } as Board, e.bones)
  ok(!flat.vias.some(v => Math.abs(v.at.x - v0.x) < 1e-6 && Math.abs(v.at.y - v0.y) < 1e-6) && e.bones[0].stub.every(st => flat.tracks.includes(st)), 'nur auf derselben Lage weiter: Via weg, Stichleitung bleibt')
}

console.log('Alles verlegen')
{
  const b = load(usb)
  const r = routeAll(b, { width: () => 0.15, via: VIA, passes: 2 })
  const air = checkLayout(r.board).airwires
  console.log(`   offen ${r.open}, Durchgänge ${r.passes}, Reihenfolge ${r.order.join(' ')}, Vias ${r.board.vias.length}`)
  ok(r.open === 0 && air.length === 0, 'D+ und D− verbunden')
  ok(Object.keys(errs(r.board)).length === 0 && octi(r.board), 'keine Regelfehler, nur 0°/45°/90°: ' + JSON.stringify(errs(r.board)))
}
{
  // D+ und D− ohne Verschränkung (D− D− D+ D+): keine Dog-Bones, keine Vias
  const r = routeAll(load([['CC', 3], ['DM', 1], ['DM', 1], ['DP', 2], ['DP', 2], ['', 0]]), { width: () => 0.15, via: VIA, passes: 2 })
  ok(r.open === 0 && r.board.vias.length === 0, `nicht verschränkt: verlegt ohne Vias (${r.board.vias.length})`)
}

console.log(failed ? `\n${failed} FEHLER` : '\nVerschränkte Pads: alles in Ordnung')
process.exit(failed ? 1 : 0)
