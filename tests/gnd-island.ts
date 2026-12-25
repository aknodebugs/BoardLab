// Masse-Inseln nach dem Verlegen: Vor dem Verlegen verbindet eine noch ungeteilte Massefläche alle Pads (keine Luftlinie),
// danach schneiden die neuen Bahnen sie in Inseln. routeAll muss die Fläche trotzdem anbinden (Anbinden, Vias zwischen den
// Lagen, Reste verlegen) und ehrlich zählen, was offen bleibt.
//   npx tsx tests/gnd-island.ts [Bibliotheksordner]   (der Teil mit dem ganzen Entwurf braucht die Bibliothek)
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { importBoard } from '../src/core/importBoard'
import { checkLayout } from '../src/core/edit/copper'
import { refillZones } from '../src/core/edit/pour'
import { fanoutPads, stitchIslands, viaFits } from '../src/core/edit/pathfind'
import { routeAll } from '../src/core/edit/routeAll'
import { addPlanes } from '../src/core/edit/layers'
import { rulesOf } from '../src/core/rules'
import { runDrc } from '../src/core/drc'
import { angleOff } from '../src/core/geom'
import type { Board } from '../src/core/model'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const errs = (b: Board) => { const m: Record<string, number> = {}; for (const v of runDrc(b).violations) if (v.severity === 'error') m[v.kind] = (m[v.kind] ?? 0) + 1; return m }
const octi = (b: Board) => b.tracks.every(t => t.m || angleOff(t.a, t.b) <= 0.5)
const VIA = { d: 0.6, drill: 0.3 }

// Platine 30 × 20 mm, GND oben und unten als Fläche. Masse: C1 (SMD oben, unten im Feld) und J1 (Bohrung, oben im Feld).
// Netz A läuft von Kante zu Kante quer über die Platine – verlegt teilt es die obere Fläche in zwei Hälften.
const pcb = (extra = '') => `(kicad_pcb (version 20221018) (generator test) (general (thickness 1.6)) (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (44 "Edge.Cuts" user))
  (net 0 "") (net 1 "GND") (net 2 "A") (net 3 "EN") (net 4 "V")
  (footprint "T:TP" (layer "F.Cu") (at 15 4) (property "Reference" "J1") (property "Value" "x") (attr through_hole) (pad "1" thru_hole circle (at 0 0) (size 1.7 1.7) (drill 1) (layers "*.Cu" "*.Mask") (net 1 "GND")))
  (footprint "T:P" (layer "F.Cu") (at 15 15) (property "Reference" "C1") (property "Value" "x") (attr smd) (pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu" "F.Paste" "F.Mask") (net 1 "GND")))
  (footprint "T:P" (layer "F.Cu") (at 1.4 10) (property "Reference" "A1") (property "Value" "x") (attr smd) (pad "1" smd rect (at 0 0) (size 2.2 1.2) (layers "F.Cu" "F.Paste" "F.Mask") (net 2 "A")))
  (footprint "T:P" (layer "F.Cu") (at 28.6 10) (property "Reference" "A2") (property "Value" "x") (attr smd) (pad "1" smd rect (at 0 0) (size 2.2 1.2) (layers "F.Cu" "F.Paste" "F.Mask") (net 2 "A")))
  ${extra}
  (gr_rect (start 0 0) (end 30 20) (stroke (width 0.1) (type default)) (fill none) (layer "Edge.Cuts")))`
const load = (extra = '') => addPlanes(importBoard('g.kicad_pcb', new TextEncoder().encode(pcb(extra))), [{ layer: 'F.Cu', net: 'GND' }, { layer: 'B.Cu', net: 'GND' }])
const base = load()
const GND = base.nets.indexOf('GND'), A = base.nets.indexOf('A')
const gndOpen = (b: Board) => checkLayout(b).airwires.filter(a => a.net === GND).length
/** so, wie der Nutzer die Platine nach dem Verlegen sieht: Flächen neu gefüllt (die App und build_design füllen beim Übernehmen) */
const filled = (b: Board) => refillZones(b).board

console.log('Ausgangslage: Fläche verbindet alles, nur A ist offen')
ok(gndOpen(base) === 0 && checkLayout(base).airwires.some(a => a.net === A), 'vor dem Verlegen keine Luftlinie in GND, A offen')

console.log('Alle verlegen: die Bahn von A teilt die obere Massefläche')
{
  const r = routeAll(base, { width: () => 0.25, via: VIA, passes: 2 })
  const seen = filled(r.board)
  console.log(`   offen laut routeAll ${r.open}, nach dem Füllen ${checkLayout(seen).airwires.length}; GND-Vias ${r.board.vias.filter(v => v.net === GND).length}, angebunden ${r.fanout}`)
  ok(gndOpen(seen) === 0, 'GND nach dem Verlegen und Füllen verbunden (vorher: C1 als Insel in der oberen Fläche)')
  ok(r.open === checkLayout(seen).airwires.length, 'routeAll zählt ehrlich: offen = Luftlinien der gefüllten Platine')
  ok(!checkLayout(r.board).clashes.some(c => c.short), 'Ergebnis ohne Kurzschluss (keine alte Füllung über den neuen Bahnen)')
  ok(r.fanout >= 1 && r.order[0] === '#fan', 'Masse-Pads werden zuerst über ein Via an die Fläche angebunden')
  ok(Object.keys(errs(r.board)).length === 0 && octi(r.board), 'keine Regelfehler, nur 0°/45°/90°: ' + JSON.stringify(errs(r.board)))
}

console.log('Nur A verlegen (Auswahl): die aufgebrochene Fläche wird trotzdem wieder angebunden')
{
  const r = routeAll(base, { width: () => 0.25, via: VIA, nets: [A], passes: 1 })
  const seen = filled(r.board)
  ok(gndOpen(seen) === 0, 'GND verbunden, obwohl nur A gewählt war')
  ok(r.fanout === 0 && r.board.vias.filter(v => v.net === GND).length === 1, 'nur nachgebessert: ein Via in die abgetrennte Inselfläche, kein Anbinden aller Pads')
  ok(r.open === 0 && !checkLayout(r.board).clashes.some(c => c.short), 'nichts offen, kein Kurzschluss')
}
{
  // GND war schon vorher offen (C1 in einer Aussparung der Flächen), A teilt die Fläche nicht: GND bleibt unangetastet
  const mid = importBoard('m.kicad_pcb', new TextEncoder().encode(pcb().replace('(at 1.4 10)', '(at 8 10)').replace('(at 28.6 10)', '(at 22 10)')))
  const cut = { layer: '*', poly: [{ x: 13, y: 13 }, { x: 17, y: 13 }, { x: 17, y: 17 }, { x: 13, y: 17 }] }
  const b = addPlanes({ ...mid, pourCutouts: [cut] }, [{ layer: 'F.Cu', net: 'GND' }, { layer: 'B.Cu', net: 'GND' }])
  const r = routeAll(b, { width: () => 0.25, via: VIA, nets: [A], passes: 1 })
  ok(gndOpen(b) === 1 && gndOpen(filled(r.board)) === 1 && !r.board.vias.some(v => v.net === GND) && !r.board.tracks.some(t => t.net === GND), 'Auswahl: schon vorher offenes GND bleibt, wie es war')
  ok(r.open === 0, 'Auswahl: offen zählt nur, was das Verlegen neu aufgebrochen hat')
}

console.log('Schon verlegte Platine, Alle verlegen: eine verbundene Fläche bleibt, wie sie ist')
{
  // 40 × 30 mm, GND oben und unten als Fläche. J1 (Bohrung, GND), C1…C4 (SMD, Pad 1 GND, Pad 2 V) – V ist schon verlegt (unter
  // den Bauteilen), die GND-Pads hängen über die obere Fläche zusammen. Offen ist nur A rechts unten, weit weg von aller Masse.
  // Vorher bekam jedes GND-Pad trotzdem Stichleitung und Via (4 Vias, 8 Bahnstücke), obwohl nichts davon nötig war.
  const cap = (ref: string, x: number, y: number) => `(footprint "T:C" (layer "F.Cu") (at ${x} ${y}) (property "Reference" "${ref}") (property "Value" "x") (attr smd)
    (pad "1" smd roundrect (at -0.8 0) (size 0.9 1) (layers "F.Cu" "F.Paste" "F.Mask") (roundrect_rratio 0.25) (net 1 "GND"))
    (pad "2" smd roundrect (at 0.8 0) (size 0.9 1) (layers "F.Cu" "F.Paste" "F.Mask") (roundrect_rratio 0.25) (net 4 "V")))`
  const seg = (a: number[], b: number[], net: number) => `(segment (start ${a[0]} ${a[1]}) (end ${b[0]} ${b[1]}) (width 0.3) (layer "F.Cu") (net ${net}))`
  const vDone = [[[12.8, 10], [12.8, 11.5]], [[12.8, 11.5], [20.8, 11.5]], [[20.8, 11.5], [20.8, 10]], [[12.8, 18], [12.8, 19.5]], [[12.8, 19.5], [20.8, 19.5]], [[20.8, 19.5], [20.8, 18]],
    [[20.8, 11.5], [22.3, 11.5]], [[22.3, 11.5], [22.3, 19.5]], [[22.3, 19.5], [20.8, 19.5]]].map(([a, b]) => seg(a, b, 4)).join('\n  ')
  const one = (ref: string, x: number) => `(footprint "T:P" (layer "F.Cu") (at ${x} 25) (property "Reference" "${ref}") (property "Value" "x") (attr smd) (pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu" "F.Paste" "F.Mask") (net 2 "A")))`
  const board = (extra: string) => importBoard('v.kicad_pcb', new TextEncoder().encode(`(kicad_pcb (version 20221018) (generator test) (general (thickness 1.6)) (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (44 "Edge.Cuts" user))
  (net 0 "") (net 1 "GND") (net 2 "A") (net 4 "V")
  (footprint "T:TP" (layer "F.Cu") (at 5 5) (property "Reference" "J1") (property "Value" "x") (attr through_hole) (pad "1" thru_hole circle (at 0 0) (size 1.7 1.7) (drill 1) (layers "*.Cu" "*.Mask") (net 1 "GND")))
  ${cap('C1', 12, 10)} ${cap('C2', 20, 10)} ${cap('C3', 12, 18)} ${cap('C4', 20, 18)} ${one('A1', 33)} ${one('A2', 36)}
  ${vDone}
  ${extra}
  (gr_rect (start 0 0) (end 40 30) (stroke (width 0.1) (type default)) (fill none) (layer "Edge.Cuts")))`))
  const onlyA = (label: string, b: Board) => {
    const g = b.nets.indexOf('GND'), a = b.nets.indexOf('A')
    const before = checkLayout(b).airwires
    const r = routeAll(b, { width: () => 0.25, via: VIA, passes: 3 })
    const newTracks = r.board.tracks.slice(b.tracks.length), newVias = r.board.vias.slice(b.vias.length), seen = filled(r.board)
    console.log(`   ${label}: neu ${newTracks.length} Bahnstücke (${[...new Set(newTracks.map(t => b.nets[t.net]))].join(', ')}), ${newVias.length} Vias, angebunden ${r.fanout}`)
    ok(before.length === 1 && before[0].net === a, `${label}: vorher ist nur A offen`)
    ok(newTracks.length >= 1 && newTracks.every(t => t.net === a) && !newVias.length && r.fanout === 0 && !r.order.includes('#fan'), `${label}: nur die Bahn für A, kein Via und keine Stichleitung an GND-Pads`)
    ok(r.open === 0 && checkLayout(seen).airwires.length === 0 && !checkLayout(seen).airwires.some(x => x.net === g), `${label}: alles verbunden, GND auch nach dem Füllen`)
    ok(Object.keys(errs(seen)).length === 0 && octi(r.board), `${label}: keine Regelfehler, nur 0°/45°/90°: ` + JSON.stringify(errs(seen)))
  }
  onlyA('GND oben und unten', addPlanes(board(''), [{ layer: 'F.Cu', net: 'GND' }, { layer: 'B.Cu', net: 'GND' }]))
  // GND nur unten, die Pads oben über Bahnen an J1: auch hier sind die Pads schon angebunden
  const ties = [[[11.2, 10], [5, 10]], [[5, 10], [5, 5]], [[19.2, 10], [19.2, 8.5]], [[19.2, 8.5], [11.2, 8.5]], [[11.2, 8.5], [11.2, 10]],
    [[11.2, 18], [5, 18]], [[5, 18], [5, 10]], [[19.2, 18], [19.2, 16.5]], [[19.2, 16.5], [11.2, 16.5]], [[11.2, 16.5], [11.2, 18]]].map(([a, b]) => seg(a, b, 1)).join('\n  ')
  onlyA('GND nur unten, Pads über Bahnen an J1', addPlanes(board(ties), [{ layer: 'B.Cu', net: 'GND' }]))
  // Gegenprobe: schon verlegt (V), aber A teilt die obere Fläche – die abgetrennte Hälfte mit C1 wird nachgebessert (ein Via),
  // die übrigen Pads bekommen nichts
  const vPads = `(footprint "T:P" (layer "F.Cu") (at 3 17) (property "Reference" "V1") (property "Value" "x") (attr smd) (pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu" "F.Paste" "F.Mask") (net 4 "V")))
  (footprint "T:P" (layer "F.Cu") (at 8 17) (property "Reference" "V2") (property "Value" "x") (attr smd) (pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu" "F.Paste" "F.Mask") (net 4 "V")))
  (segment (start 3 17) (end 8 17) (width 0.25) (layer "F.Cu") (net 4))`
  const part = load(vPads)
  const r = routeAll(part, { width: () => 0.25, via: VIA, passes: 2 })
  const seen = filled(r.board), gv = r.board.vias.filter(v => v.net === GND)
  ok(gndOpen(part) === 0 && gndOpen(seen) === 0 && r.open === 0, 'teilweise verlegt, A teilt die Fläche: GND danach wieder verbunden, nichts offen')
  ok(r.fanout === 0 && gv.length === 1 && !r.board.tracks.some(t => t.net === GND), `nur nachgebessert: ein Via in die abgetrennte Hälfte (${gv.length}), kein Anbinden aller Pads`)
  ok(Object.keys(errs(seen)).length === 0 && octi(r.board), 'keine Regelfehler, nur 0°/45°/90°: ' + JSON.stringify(errs(seen)))
}

console.log('Schon verlegte Platine, Nachbessern scheitert: dann doch zuerst anbinden')
{
  // G1 (GND) sitzt am oberen Rand zwischen A1 und A2; die Fläche erreicht G1 nur von unten. V ist schon verlegt (keine
  // frische Platine). Die Bahn von A1 nach A2 läuft unten um G1 herum und schließt es gegen den Rand ein: kein Platz für ein
  // Via in der Insel, kein Weg für eine Bahn. Vorher blieb GND offen (G-gnd-V1-R1); jetzt bekommt G1 im nächsten Durchgang
  // vor dem Verlegen Stichleitung und Via, und A läuft darum herum.
  const p = (ref: string, x: number, y: number, net: number, nn: string) => `(footprint "T:P" (layer "F.Cu") (at ${x} ${y}) (property "Reference" "${ref}") (property "Value" "x") (attr smd) (pad "1" smd rect (at 0 0) (size 0.8 1) (layers "F.Cu" "F.Paste" "F.Mask") (net ${net} "${nn}")))`
  const src = `(kicad_pcb (version 20221018) (generator test) (general (thickness 1.6)) (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (44 "Edge.Cuts" user))
  (net 0 "") (net 1 "GND") (net 2 "A") (net 4 "V")
  (footprint "T:TP" (layer "F.Cu") (at 15 15) (property "Reference" "J1") (property "Value" "x") (attr through_hole) (pad "1" thru_hole circle (at 0 0) (size 1.7 1.7) (drill 1) (layers "*.Cu" "*.Mask") (net 1 "GND")))
  ${p('G1', 15, 0.9, 1, 'GND')} ${p('A1', 13.9, 0.9, 2, 'A')} ${p('A2', 16.1, 0.9, 2, 'A')} ${p('V1', 3, 17, 4, 'V')} ${p('V2', 8, 17, 4, 'V')}
  (segment (start 3 17) (end 8 17) (width 0.25) (layer "F.Cu") (net 4))
  (gr_rect (start 0 0) (end 30 20) (stroke (width 0.1) (type default)) (fill none) (layer "Edge.Cuts")))`
  const edge = addPlanes(importBoard('e.kicad_pcb', new TextEncoder().encode(src)), [{ layer: 'F.Cu', net: 'GND' }, { layer: 'B.Cu', net: 'GND' }])
  const g = edge.nets.indexOf('GND'), a = edge.nets.indexOf('A')
  const before = checkLayout(edge).airwires
  ok(before.length === 1 && before[0].net === a, 'vorher ist nur A offen, G1 hängt über die Fläche an')
  // der verhandelnde Router braucht den Rückfall nicht: A weicht aus, Inseln verbindet er selbst
  { const r = routeAll(edge, { width: () => 0.25, via: VIA }), seen = filled(r.board); ok(r.open === 0 && checkLayout(seen).airwires.length === 0, 'verhandelnder Router: A verlegt, GND bleibt verbunden') }
  for (const passes of [1, 3]) {
    const r = routeAll(edge, { width: () => 0.25, via: VIA, passes, engine: 'alt' })
    const seen = filled(r.board)
    console.log(`   passes ${passes}: offen ${r.open}, Durchgänge ${r.passes}, angebunden ${r.fanout}, Reihenfolge ${r.order.join(' ')}`)
    ok(checkLayout(seen).airwires.filter(x => x.net === g).length === 0 && r.open === checkLayout(seen).airwires.length && r.open === 0, `passes ${passes}: GND nach dem Füllen verbunden, nichts offen, ehrlich gezählt`)
    ok(r.fanout >= 1 && r.order.includes('#fan') && r.board.vias.some(v => v.net === g), `passes ${passes}: G1 über Stichleitung und Via angebunden (Rückfall auf Anbinden)`)
    ok(Object.keys(errs(seen)).length === 0 && octi(r.board), `passes ${passes}: keine Regelfehler, nur 0°/45°/90°: ` + JSON.stringify(errs(seen)))
  }
}

console.log('Inseln über ein Via anbinden (stitchIslands)')
{
  // A schon verlegt: die Insel um C1 entsteht beim Füllen
  const split = filled(load('(segment (start 1.4 10) (end 28.6 10) (width 0.25) (layer "F.Cu") (net 2))'))
  ok(gndOpen(split) === 1, 'Ausgangslage: C1 sitzt allein in der unteren Hälfte der oberen Fläche')
  const s = stitchIslands(split, GND, VIA)
  const v = s.board.vias.find(x => x.net === GND)
  ok(s.added === 1 && s.parts === 1 && !!v, `ein Via verbindet die Insel mit der Fläche unten (${v ? `${v.at.x.toFixed(2)}, ${v.at.y.toFixed(2)}` : '–'})`)
  ok(!!v && v.at.y > 10.5 && viaFits(split, v.at, GND, VIA).ok, 'Via sitzt in der Insel und hält alle Abstände')
  const after = filled(s.board)
  ok(gndOpen(after) === 0 && Object.keys(errs(after)).length === 0, 'nach dem Füllen verbunden, ohne Regelfehler')
  ok(stitchIslands(after, GND, VIA).added === 0, 'zweiter Aufruf ändert nichts')
  // Eine Insel ohne passende Fläche auf der anderen Lage bleibt stehen (dafür ist das Verlegen da)
  const top = refillZones({ ...split, pours: split.pours!.filter(p => p.layer === 'F.Cu') }).board
  ok(stitchIslands(top, GND, VIA).added === 0, 'ohne Fläche auf der anderen Lage kein Via')
}

console.log('Anbinden: Via nicht in die Gasse vor dem Pin des Nachbarbauteils')
{
  // Reihe wie am EN-Pin eines ESP32: R1 (EN/V) über C1 (GND/EN), dicht gestellt; R1.1 zeigt nach unten auf C1.2
  const two = (ref: string, y: number, a: [number, string], b: [number, string]) => `(footprint "T:R" (layer "F.Cu") (at 10 ${y}) (property "Reference" "${ref}") (property "Value" "x") (attr smd)
    (pad "1" smd roundrect (at 0 0.82) (size 0.9 0.95) (layers "F.Cu" "F.Paste" "F.Mask") (roundrect_rratio 0.25) (net ${a[0]} "${a[1]}"))
    (pad "2" smd roundrect (at 0 -0.82) (size 0.9 0.95) (layers "F.Cu" "F.Paste" "F.Mask") (roundrect_rratio 0.25) (net ${b[0]} "${b[1]}")))`
  const b = load(two('R1', 6.75, [4, 'V'], [3, 'EN']) + two('R9', 10.25, [3, 'EN'], [1, 'GND']))
  const c2 = b.footprints.find(f => f.ref === 'R9')!.pads.find(p => p.num === '2')!
  const r1 = b.footprints.find(f => f.ref === 'R1')!.pads.find(p => p.num === '1')!
  const f = fanoutPads(b, GND, { w: 0.4, via: VIA })
  const v = f.board.vias.find(x => Math.hypot(x.at.x - c2.at.x, x.at.y - c2.at.y) < 3.5)
  console.log(`   R1.1 bei y ${r1.at.y.toFixed(2)}, GND-Pad bei y ${c2.at.y.toFixed(2)}, Via bei ${v ? `${v.at.x.toFixed(2)}, ${v.at.y.toFixed(2)}` : '–'}`)
  ok(!!v, 'GND-Pad angebunden')
  // vorher: Via genau auf der Achse von R1.1 zwischen den Pads (der einzige Weg, den der Fluchtweg nicht „blockiert",
  // gab es nicht, weil der Fluchtweg von R1.1 durch das GND-Pad selbst lief)
  const free = VIA.d / 2 + rulesOf(b).clearance
  ok(!!v && !(Math.abs(v.at.x - r1.at.x) < free && v.at.y > r1.at.y && v.at.y < c2.at.y), `Via nicht im Fluchtweg vor R1.1 (Abstand zur Pin-Achse ${v ? Math.abs(v.at.x - r1.at.x).toFixed(2) : '–'} mm)`)
  // Fläche nur unten und noch ohne Berührung (beim Füllen als Insel entfernt): Anbinden erreicht sie trotzdem
  const solo = addPlanes(importBoard('s.kicad_pcb', new TextEncoder().encode(pcb(two('R9', 10.25, [3, 'EN'], [1, 'GND'])).replace(/\(footprint "T:TP"[^\n]*\n/, ''))), [{ layer: 'B.Cu', net: 'GND' }])
  const sf = fanoutPads(solo, GND, { w: 0.4, via: VIA })
  ok(!solo.zones.some(z => z.net === GND) && sf.added >= 2 && gndOpen(filled(sf.board)) === 0, `leere Fläche unten: ${sf.added} Pads angebunden, danach alles verbunden`)
}

// ---------- der gemeldete Entwurf, ohne Sprachmodell: plan_design → build_design → route_all ----------
const lib = process.argv[2] ?? process.env.BOARDLAB_LIB ?? '../BoardLab-Bibliothek'
if (!existsSync(join(lib, 'index', 'symbols.json'))) console.log('Bibliothek nicht gefunden – ganzer Entwurf übersprungen')
else {
  process.env.BOARDLAB_LIB = lib
  const { Session } = await import('../src/mcp/session')
  console.log('ESP32 mit CAN und zwei Relais, 24 V von der Hutschiene, empfohlene Ergänzungen')
  const text = 'ESP32-Steuerung mit CAN-Bus und zwei Relais-Ausgängen, Versorgung 24 V von der Hutschiene, eine Status-LED'
  const s = new Session(), t0 = Date.now()
  const sg = s.suggestDesign({ text, pick: ['protect', 'busprotect', 'vsense', 'pwrled', 'button'] }) as { requirements: unknown; picked: string[] }
  s.planDesign({ requirements: sg.requirements })
  s.buildDesign({ text: '', requirements: sg.requirements, route: false })
  const ra = s.routeAll({}) as { open_after: number; still_open: string[]; pads_connected_to_planes: number }
  const b = s.board!, gnd = b.nets.findIndex(n => n.replace(/^\//, '') === 'GND')
  const left = checkLayout(b).airwires
  console.log(`   ${Math.round((Date.now() - t0) / 1000)} s; Ergänzungen ${sg.picked.join(', ')}; offen ${ra.open_after} (${ra.still_open.join(', ') || '–'}), angebunden ${ra.pads_connected_to_planes}`)
  ok(left.filter(a => a.net === gnd).length === 0, 'nach dem ersten Verlegen keine offene GND-Verbindung (vorher u. a. C1.2 am EN-Pin als Insel)')
  ok(ra.pads_connected_to_planes > 10, 'GND-Pads über Vias an die Flächen angebunden')
  ok(ra.open_after === left.length, 'route_all meldet, was nach dem Füllen wirklich offen ist')
  const e = errs(b); delete e.open
  ok(Object.keys(e).length === 0 && octi(b), 'keine Regelfehler außer offenen Verbindungen, Leiterbahnen nur 0°/45°/90°: ' + JSON.stringify(e))

  // Leistungsnetze, die nur schmal durchkommen: früher lief die ganze Strecke mit 0,25 mm (VIN 13, M1_OUT2 7 Bahnstücke
  // zu schmal); jetzt wird nur das Stück am engen Pad schmal, der Rest bekommt die Sollbreite
  const run = (text: string, pick: string[]) => {
    const s = new Session(), t0 = Date.now()
    const sg = s.suggestDesign({ text, pick }) as { requirements: unknown }
    s.planDesign({ requirements: sg.requirements })
    s.buildDesign({ text: '', requirements: sg.requirements, route: false })
    const ra = s.routeAll({}) as { open_after: number; still_open: string[] }
    const b = s.board!, gnd = b.nets.findIndex(n => n.replace(/^\//, '') === 'GND')
    const e = errs(b)
    console.log(`   ${Math.round((Date.now() - t0) / 1000)} s; offen ${ra.open_after} (${ra.still_open.join(', ') || '–'}), Regelfehler ${JSON.stringify(e)}`)
    return { b, e, gndOpen: checkLayout(b).airwires.filter(a => a.net === gnd).length, open: ra.open_after }
  }
  console.log('Motorsteuerung, 9 V Batterie, 2 Lagen: Leistungsbahnen nicht auf ganzer Länge schmal')
  const m = run('Motorsteuerung für 2 DC-Motoren mit ESP32, 9 V Batterie', ['protect', 'vsense'])
  ok(m.gndOpen === 0, 'keine offene GND-Verbindung')
  ok((m.e.width ?? 0) <= 6, `höchstens 6 zu schmale Bahnstücke (vorher 20): ${m.e.width ?? 0}`)
  ok(m.open <= 8, `nicht deutlich mehr offen als vorher (6–7): ${m.open}`)
  // ring: Restring der Bibliotheks-Footprints, nicht Sache des Verlegens
  ok(Object.keys(m.e).every(k => ['open', 'width', 'ring'].includes(k)) && octi(m.b), 'sonst keine Regelfehler, nur 0°/45°/90°')

  // USB-C: A6/B6 (D+) und A7/B7 (D−) liegen verschränkt; früher schloss die zuerst verlegte Brücke D− das Pad A6 ein und
  // USB_DP blieb offen. Jetzt holt routeAll D+ vorher über Stichleitung und Via aus der Reihe (escapeInterleaved).
  console.log('ESP32 mit 2 Relais, Netzteil 12 V, 2 Lagen')
  const r = run('ESP32 mit 2 Relais, Netzteil 12 V', ['protect', 'led'])
  ok(r.gndOpen === 0, 'keine offene GND-Verbindung')
  ok(r.open === 0, `alles verlegt, auch USB_DP an der USB-C-Buchse (vorher 1 offen): ${r.open}`)
  const re = { ...r.e }; delete re.open
  ok(Object.keys(re).length === 0 && octi(r.b), 'keine Regelfehler außer offenen Verbindungen, nur 0°/45°/90°')

  // Erst ein paar Netze gewählt verlegen, dann „Alle verlegen" (G-gnd-V1-R1): Die Platine ist dann nicht mehr frisch, GND
  // wird nur nachgebessert – scheitert das, muss doch angebunden werden. Vorher blieben GND-Pads offen (LED: C4.2–U3.4).
  const stepwise = (text: string, pick: string[], sel: string[]) => {
    const s = new Session(), t0 = Date.now()
    const sg = s.suggestDesign({ text, pick }) as { requirements: unknown }
    s.planDesign({ requirements: sg.requirements })
    s.buildDesign({ text: '', requirements: sg.requirements, route: false })
    s.routeAll({ nets: sel })
    const ra = s.routeAll({}) as { open_after: number; still_open: string[] }
    const b = s.board!, gnd = b.nets.findIndex(n => n.replace(/^\//, '') === 'GND')
    const e = errs(b); delete e.open
    console.log(`   ${Math.round((Date.now() - t0) / 1000)} s; offen ${ra.open_after} (${ra.still_open.join(', ') || '–'}), Regelfehler ${JSON.stringify(e)}`)
    return { gndOpen: checkLayout(b).airwires.filter(a => a.net === gnd).length, open: ra.open_after, e, octi: octi(b) }
  }
  console.log('LED-Streifen 24 V: erst ESP_EN und +3V3, dann alle')
  const l = stepwise('Steuerung für zwei LED-Streifen 24 V mit ESP32', ['protect', 'pwrled', 'led'], ['ESP_EN', '+3V3'])
  ok(l.gndOpen === 0, 'keine offene GND-Verbindung (vorher C4.2–U3.4 offen)')
  ok(l.open === 0, `alles verlegt (136bb17: 2 offen, davor 4): ${l.open}`)
  ok(Object.keys(l.e).length === 0 && l.octi, 'keine Regelfehler außer offenen Verbindungen, nur 0°/45°/90°')
  console.log('USB-C, Taster, zwei LEDs: erst VBUS und +3V3, dann alle')
  const u = stepwise('ESP32 mit USB-C, einem Taster und zwei LEDs', ['button'], ['VBUS', '+3V3'])
  ok(u.gndOpen === 0, 'keine offene GND-Verbindung (vorher C5.2 offen)')
  ok(u.open === 0, `alles verlegt (vorher 1–2 offen): ${u.open}`)
  ok(Object.keys(u.e).length === 0 && u.octi, 'keine Regelfehler außer offenen Verbindungen, nur 0°/45°/90°')
}

console.log(failed ? `\n${failed} FEHLER` : '\nMasse-Inseln: alles in Ordnung')
process.exit(failed ? 1 : 0)
