// Einschnürung am kleinen Pad und ganzer Pfad über Vias:  npx tsx tests/neck.ts
import type { Board } from '../src/core/model'
import { neckedTracks } from '../src/core/edit/neck'
import { trackPath } from '../src/core/edit/edit'
import { neckSegments, runDrc } from '../src/core/drc'
import { importBoard } from '../src/core/importBoard'
import { rulesOf } from '../src/core/rules'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }

const pad = (x: number, y: number, sx: number, sy: number) => ({ num: '1', type: 'smd', shape: 'rect', at: { x, y }, size: { x: sx, y: sy }, rot: 0, layers: ['F.Cu', 'F.Paste', 'F.Mask'], net: 1 })
const b = {
  nets: ['', 'VM'], copperLayers: ['F.Cu', 'B.Cu'], copperThickness: {}, tracks: [], vias: [], zones: [], outline: [[{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 50 }, { x: 0, y: 50 }]],
  bbox: { minX: 0, minY: 0, maxX: 50, maxY: 50 },
  footprints: [{ ref: 'U1', value: '', lib: '', at: { x: 30, y: 10 }, rot: 0, side: 'top', pads: [pad(30, 10, 0.3, 1.5)], graphics: [], props: {} },
    { ref: 'J1', value: '', lib: '', at: { x: 5, y: 10 }, rot: 0, side: 'top', pads: [pad(5, 10, 2.5, 2.5)], graphics: [], props: {} }]
} as unknown as Board

console.log('Einschnürung')
let r = neckedTracks(b, [{ x: 5, y: 10 }, { x: 30, y: 10 }], 'F.Cu', 1.0, 1)
const thin = r.tracks.filter(t => t.w < 1), wide = r.tracks.filter(t => t.w === 1)
ok(r.necks === 1 && thin.length === 1 && thin[0].b.x === 30, `1 mm auf 0,3-mm-Pad: letztes Stück schmal (${thin[0]?.w} mm)`)
ok(thin[0].w <= 0.24 + 1e-9 && thin[0].w >= 0.1, 'schmale Breite höchstens 80 % der Pad-Seite')
ok(Math.abs(thin[0].a.x - (30 - 1.35)) < 1e-6, `Einschnürung beginnt 1,35 mm vor der Pad-Mitte (${thin[0].a.x})`)
ok(wide.length === 1 && wide[0].a.x === 5, 'am großen Pad (J1) bleibt die Bahn breit')
r = neckedTracks(b, [{ x: 5, y: 10 }, { x: 30, y: 10 }], 'F.Cu', 0.2, 1)
ok(r.necks === 0 && r.tracks.length === 1 && r.tracks[0].w === 0.2, 'schmale Bahn: keine Einschnürung')
r = neckedTracks(b, [{ x: 30, y: 10 }, { x: 20, y: 10 }, { x: 20, y: 30 }], 'F.Cu', 0.8, 1)
ok(r.tracks[0].w < 0.8 && r.tracks[r.tracks.length - 1].w === 0.8 && r.tracks[0].a.x === 30, 'auch am Anfang (Start im kleinen Pad)')

console.log('Regelprüfung erkennt die Einschnürung auch mit Rechenrauschen in der Pad-Mitte')
{
  // h08/h32: Pad-Mitte 42,33749999999999 (aus der Drehung), Bahn beginnt bei 42,3375 (Router rundet auf 0,1 µm) –
  // gerundet auf 1 µm lagen beide in verschiedenen Fächern, die Einschnürung galt als zu schmale Bahn
  const y = 42.3375 - 1e-14, sot = (x: number) => ({ ...pad(x, y, 0.6, 1.325), net: 1 })
  const nb = { ...b, footprints: [{ ...b.footprints[0], pads: [sot(18.300000000000008)] }], tracks: [
    { layer: 'F.Cu', a: { x: 18.3, y: 42.3375 }, b: { x: 18.3, y: 43.6 }, w: 0.45, net: 1 },
    { layer: 'F.Cu', a: { x: 18.3, y: 43.6 }, b: { x: 18.3, y: 45.2 }, w: 0.8, net: 1 },
    { layer: 'F.Cu', a: { x: 18.3, y: 42.3375 }, b: { x: 18.3, y: 39 }, w: 0.45, net: 1 }
  ] } as unknown as Board
  ok(Math.round(y * 1e3) !== Math.round(42.3375 * 1e3), 'Ausgangslage: die alte Rundung trennt Pad und Bahnende')
  const nk = neckSegments(nb, 0.15, () => 0.8)
  ok(nk.has(0), 'kurzes schmales Stück am Pad ist eine Einschnürung')
  ok(!nk.has(2), 'zu langes schmales Stück (3,3 mm) bleibt zu schmal')
  // ganze Regelprüfung auf einer importierten Platine mit Stromklasse 0,8 mm
  const seg = (y1: number, y2: number, w: number) => `(segment (start 18.3 ${y1}) (end 18.3 ${y2}) (width ${w}) (layer "F.Cu") (net 1))`
  const src = `(kicad_pcb (version 20221018) (generator test) (general (thickness 1.6)) (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (44 "Edge.Cuts" user))
    (net 0 "") (net 1 "VIN")
    (footprint "T:P" (layer "F.Cu") (at 18.300000000000008 ${y}) (property "Reference" "U4") (property "Value" "x") (attr smd) (pad "3" smd rect (at 0 0) (size 0.6 1.325) (layers "F.Cu" "F.Paste" "F.Mask") (net 1 "VIN")))
    (footprint "T:P" (layer "F.Cu") (at 18.3 45.2) (property "Reference" "C8") (property "Value" "x") (attr smd) (pad "1" smd rect (at 0 0) (size 1 1.45) (layers "F.Cu" "F.Paste" "F.Mask") (net 1 "VIN")))
    ${seg(42.3375, 43.6, 0.45)} ${seg(43.6, 45.2, 0.8)}
    (gr_rect (start 10 30) (end 30 50) (stroke (width 0.1) (type default)) (fill none) (layer "Edge.Cuts")))`
  const ib = importBoard('n.kicad_pcb', new TextEncoder().encode(src))
  ib.rules = { ...rulesOf(ib), classes: [{ name: 'Strom 2 A', nets: ['VIN'], trackWidth: 0.8, current: 2 }] }
  const w = runDrc(ib).violations.filter(v => v.kind === 'width')
  ok(ib.footprints[0].pads[0].at.y !== 42.3375 && w.length === 0, `Regelprüfung: kein Breitenfehler an der Einschnürung (${w.map(v => v.text).join('; ') || '–'})`)
}

console.log('Einschnürung bei vielen kurzen Stücken am selben Pad')
{
  // Alle Pfade einzeln abzulaufen wäre hier 24! – ein Entwurf mit Motortreiber kam so nicht mehr zurück
  const p0 = { x: 20, y: 20 }, t = (a: { x: number; y: number }, b: { x: number; y: number }) => ({ layer: 'F.Cu', a, b, w: 0.3, net: 1 })
  const many = Array.from({ length: 24 }, (_, i) => t(p0, { x: 20 + 0.01 * (i % 3), y: 20.01 }))
  const nb = { ...b, footprints: [{ ...b.footprints[0], pads: [pad(20, 20, 0.6, 0.6)] }], tracks: [...many, t({ x: 20, y: 20.01 }, { x: 20, y: 21 }), t({ x: 20, y: 21 }, { x: 20, y: 21.2 }), t({ x: 20, y: 21 }, { x: 21, y: 21 })] } as unknown as Board
  const nk = neckSegments(nb, 0.15, () => 0.8)
  ok(many.every((_, i) => nk.has(i)) && nk.has(24) && nk.has(25) && !nk.has(26), 'alle Stücke bis 1,3 mm ab Padmitte sind Hals, der längere Abzweig nicht')
}

console.log('Ganzer Pfad über Vias')
const p = {
  ...b, tracks: [
    { layer: 'F.Cu', a: { x: 5, y: 10 }, b: { x: 10, y: 10 }, w: 0.3, net: 1 },
    { layer: 'F.Cu', a: { x: 10, y: 10 }, b: { x: 15, y: 15 }, w: 0.3, net: 1 },
    { layer: 'B.Cu', a: { x: 15, y: 15 }, b: { x: 25, y: 15 }, w: 0.3, net: 1 },
    { layer: 'B.Cu', a: { x: 25, y: 15 }, b: { x: 30, y: 10 }, w: 0.3, net: 1 },
    { layer: 'B.Cu', a: { x: 40, y: 40 }, b: { x: 45, y: 40 }, w: 0.3, net: 1 }
  ], vias: [{ at: { x: 15, y: 15 }, d: 0.6, drill: 0.3, net: 1 }]
} as unknown as Board
const tp = trackPath(p, 3)
ok(tp.tracks.sort().join() === '0,1,2,3' && tp.vias.join() === '0', `Klick auf ein Stück unten: alle 4 Stücke und das Via (${tp.tracks.join(',')})`)

console.log(failed ? `\n${failed} Fehler` : '\nEinschnürung und Pfad: alles in Ordnung')
if (failed) process.exit(1)
