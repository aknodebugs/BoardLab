// Strom je Leiterbahn prüfen:  npx tsx tests/ampacity.ts [Platinen ...]
import { readFileSync, existsSync } from 'node:fs'
import { basename } from 'node:path'
import { importBoard } from '../src/core/importBoard'
import { netCurrents, neededWidth, setNetCurrent, trackLoads, viaCurrent, widenWeak } from '../src/core/current/ampacity'
import { ipc2221Current, ipc2221Width, netStats } from '../src/core/checks'
import { rulesOf } from '../src/core/rules'
import { orderCheck } from '../src/core/export/order'
import type { Board } from '../src/core/model'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }

console.log('Formel')
ok(Math.abs(ipc2221Current(ipc2221Width(2, 0.035), 0.035) - 2) < 1e-9, 'Breite und Strom sind Umkehrungen')
{
  // 12 A auf 9,3 mm (35 µm): IPC-2221 sagt 10 K, die Messungen der IPC-2152 ohne Kupfer darunter 215,3·144/(366^1,15·1,378) = 25 K
  const w = Math.ceil(ipc2221Width(12, 0.035) * 10) / 10, b = { name: 't', source: 'boardlab', thickness: 1.6, copperLayers: ['F.Cu', 'B.Cu'], copperThickness: { 'F.Cu': 0.035, 'B.Cu': 0.035 }, outline: [], bbox: { minX: 0, minY: 0, maxX: 60, maxY: 20 }, graphics: [], texts: [], tracks: [{ layer: 'F.Cu', a: { x: 5, y: 10 }, b: { x: 55, y: 10 }, w, net: 1 }], vias: [], zones: [], footprints: [], nets: ['', 'P'], warnings: [] } as unknown as Board
  const n = trackLoads({ ...b, rules: setNetCurrent(rulesOf(b), 'P', 12) })[0], hint = n.basis?.limits?.find(l => /IPC-2152/.test(l))
  ok(n.level !== 'weak' && !!hint && Math.abs(+hint.match(/rund (\d+) K/)![1] - 25) <= 1, `breite Bahn ${w} mm reicht nach IPC-2221, Hinweis auf die Messungen der IPC-2152: ${hint}`)
}
const w1 = ipc2221Width(1, 0.035)
ok(w1 > 0.25 && w1 < 0.35, `1 A außen bei 10 K braucht etwa 0,3 mm (${w1.toFixed(3)} mm)`)
ok(ipc2221Width(1, 0.035, 10, false) > 2 * w1, 'innen deutlich breiter')
ok(viaCurrent(0.3) > 0.8 && viaCurrent(0.3) < 2, `Via 0,3 mm trägt etwa 1 A (${viaCurrent(0.3).toFixed(2)} A)`)

console.log('Kleine Platine')
const pad = (num: string, x: number, y: number, net: number, name: string) => `(pad "${num}" smd rect (at ${x} ${y}) (size 1 1) (layers "F.Cu" "F.Paste" "F.Mask") (net ${net} "${name}"))`
const pcb = `(kicad_pcb (version 20221018) (generator test) (general (thickness 1.6)) (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (44 "Edge.Cuts" user))
  (net 0 "") (net 1 "VIN") (net 2 "SIG") (net 3 "VMOT")
  (footprint "T:P" (layer "F.Cu") (at 0 0) (property "Reference" "J1") (property "Value" "x") (attr smd) ${pad('1', 5, 5, 1, 'VIN')} ${pad('2', 25, 5, 1, 'VIN')} ${pad('3', 5, 10, 2, 'SIG')} ${pad('4', 25, 10, 2, 'SIG')} ${pad('5', 5, 15, 3, 'VMOT')} ${pad('6', 25, 15, 3, 'VMOT')})
  (segment (start 5 5) (end 15 5) (width 1.2) (layer "F.Cu") (net 1)) (segment (start 15 5) (end 20 5) (width 0.25) (layer "F.Cu") (net 1)) (segment (start 20 5) (end 25 5) (width 0.9) (layer "F.Cu") (net 1))
  (segment (start 5 10) (end 25 10) (width 0.2) (layer "F.Cu") (net 2))
  (segment (start 5 15) (end 15 15) (width 1.5) (layer "F.Cu") (net 3)) (segment (start 15 15) (end 25 15) (width 1.5) (layer "B.Cu") (net 3)) (via (at 15 15) (size 0.6) (drill 0.3) (layers "F.Cu" "B.Cu") (net 3))
  (gr_rect (start 0 0) (end 30 20) (stroke (width 0.1) (type default)) (fill none) (layer "Edge.Cuts")))`
const base = importBoard('a.kicad_pcb', new TextEncoder().encode(pcb))
ok(trackLoads(base).length === 0, 'ohne Stromangabe wird nichts bewertet')
let rules = setNetCurrent(rulesOf(base), 'VIN', 2)
rules = { ...rules, classes: [{ name: 'Motor', nets: ['VM*'], current: 2 }] }
const b: Board = { ...base, rules }
const cur = netCurrents(b)
ok(cur.get(1)?.from === 'net' && cur.get(3)?.from === 'class' && !cur.has(2), 'Strom aus Netzangabe und aus der Netzklasse (Muster VM*)')
const loads = trackLoads(b)
const vin = loads.find(n => n.name === 'VIN')!, vm = loads.find(n => n.name === 'VMOT')!
ok(loads[0] === vin && vin.level === 'weak' && vin.weak.length === 1 && b.tracks[vin.weak[0]].w === 0.25 && Math.abs(vin.weakLen - 5) < 1e-9, 'VIN: das 0,25-mm-Stück ist zu schmal, steht oben')
ok(vin.tight.length === 1 && b.tracks[vin.tight[0]].w === 0.9, `0,9 mm ist knapp (braucht ${vin.needOuter.toFixed(2)} mm)`)
ok(vin.minWidth === 0.25 && vin.minCap < 1 && !!vin.at && Math.abs(vin.at.x - 17.5) < 1e-9, `schmalste Stelle trägt ${vin.minCap.toFixed(2)} A`)
ok(vm.level === 'tight' && vm.weak.length === 0 && vm.weakVias.length === 1 && !vm.viaSolved, 'VMOT: Bahnen reichen, das einzelne Via ist der Engpass (auch ohne Stromverteilung: allein im Verbund)')
{
  // Via-Feld statt Einzel-Via: ohne Stromverteilung nur Abschätzung (Worst Case), nicht „zu schwach"
  const field = Array.from({ length: 9 }, (_, k) => ({ at: { x: 14.2 + 0.8 * (k % 3), y: 14.2 + 0.8 * Math.floor(k / 3) }, d: 0.6, drill: 0.3, net: 3 }))
  const bf: Board = { ...b, vias: field }
  const est = trackLoads(bf).find(n => n.name === 'VMOT')!
  ok(est.weakVias.length === 0 && est.viaRisk.length === 9 && est.level === 'ok' && !est.viaSolved, `Via-Feld 9 × 0,3 mm für 2 A ohne Stromverteilung: nicht zu schwach, 9 Vias als Worst Case vermerkt (einzeln ${est.viaCap.toFixed(2)} A)`)
  // mit Stromverteilung: tatsächlicher Strom je Via zählt
  const flows = (amps: number[]) => ({ nets: new Set([3]), amps: new Map(amps.map((a, i) => [i, a])) })
  const even = trackLoads(bf, 10, rulesOf(bf), flows(field.map(() => 2 / 9)))
  const v = even.find(n => n.name === 'VMOT')!
  ok(v.viaSolved && v.weakVias.length === 0 && v.viaRisk.length === 0 && v.level === 'ok' && Math.abs(v.viaMax!.amps - 2 / 9) < 1e-12, 'mit Stromverteilung (2/9 A je Via): in Ordnung')
  const uneven = trackLoads(bf, 10, rulesOf(bf), flows([1.6, ...field.slice(1).map(() => 0.05)])).find(n => n.name === 'VMOT')!
  ok(uneven.weakVias.length === 1 && uneven.weakVias[0] === 0 && uneven.level === 'tight' && uneven.viaMax!.i === 0, 'ein Via mit 1,6 A über seiner Belastbarkeit: als zu schwach gemeldet')
  const close = trackLoads(bf, 10, rulesOf(bf), flows([1.3, ...field.slice(1).map(() => 0.09)])).find(n => n.name === 'VMOT')!
  ok(close.weakVias.length === 0 && close.level === 'tight', 'knapp (1,3 A bei 1,41 A Belastbarkeit): knapp, nicht zu schwach')
  // Hülsendicke aus der Regel geht in die Belastbarkeit ein
  const thick = trackLoads({ ...bf, rules: { ...rules, viaPlating: 0.025 } }).find(n => n.name === 'VMOT')!
  ok(thick.viaCap > est.viaCap * 1.2, `dickere Hülse (25 µm, Regel) trägt mehr (${thick.viaCap.toFixed(2)} A statt ${est.viaCap.toFixed(2)} A)`)
}
{
  // Einschnürung direkt am Pad (1 mm ab der Padmitte): knapp, nicht zu schmal – und nicht die „schmalste Stelle"
  const nb: Board = { ...b, tracks: [...b.tracks, { a: { x: 5, y: 5 }, b: { x: 5, y: 6 }, w: rulesOf(b).trackWidth, layer: 'F.Cu', net: 1 }] }
  const v2 = trackLoads(nb).find(n => n.name === 'VIN')!
  ok(v2.weak.length === 1 && v2.tight.includes(nb.tracks.length - 1) && v2.minWidth === 0.25, `Hals am Pad gilt als knapp, schmalste Stelle bleibt das 0,25-mm-Stück (${v2.minWidth} mm)`)
}
ok(orderCheck(b).items.some(i => /zu schmal für den Strom/.test(i.title) && /VIN/.test(i.title) && i.level === 'warn'), 'Bestellampel nennt das Netz')
ok(trackLoads(b, 30).find(n => n.name === 'VIN')!.needOuter < vin.needOuter, 'mehr erlaubte Erwärmung → schmaler')
const wide = widenWeak(b)
const after = trackLoads(wide.board).find(n => n.name === 'VIN')!
ok(wide.changed === 1 && after.weak.length === 0 && wide.board.tracks[vin.weak[0]].w === neededWidth(b, 'F.Cu', 2) && wide.board.tracks[0].w === 1.2, `verbreitern: 0,25 → ${wide.board.tracks[vin.weak[0]].w} mm, andere bleiben`)
ok(widenWeak(wide.board).changed === 0 && widenWeak(b, 3).changed === 0, 'nichts zu tun: Platine bleibt')
ok(!rulesOf({ ...b, rules: setNetCurrent(rules, '/vin', undefined) }).netCurrent, 'Stromangabe löschen (Groß/Klein, führender Schrägstrich)')
ok(!orderCheck(wide.board).items.some(i => /zu schmal/.test(i.title)) && orderCheck(wide.board).items.some(i => i.title === 'Strom je Leiterbahn'), 'danach grün in der Bestellampel')

{
  // A-61: 30 mm lange Reihe aus Vias im Abstand 2 mm zählt nicht als ein Verbund: im Umkreis von 5 mm arbeiten höchstens fünf mit
  const one = viaCurrent(0.3), row = (n: number, p: number): Board => ({ ...b, tracks: [], vias: Array.from({ length: n }, (_, i) => ({ at: { x: 5 + i * p, y: 20 }, d: 0.6, drill: 0.3, net: 1 })) })
  const load = (x: Board, amps: number) => trackLoads({ ...x, rules: setNetCurrent(rules, 'VIN', amps) }).find(n => n.name === 'VIN')!
  const long = row(16, 2)
  ok(load(long, 5.2 * one).weakVias.length === 16 && load(long, 4.8 * one).weakVias.length === 0, `Via-Reihe 30 mm: trägt als Verbund ${(5 * one).toFixed(1)} A, nicht ${(16 * one).toFixed(1)} A`)
  ok(load(row(9, 0.7), 8.5 * one).weakVias.length === 0, 'enges Feld (9 Vias auf 5,6 mm) zählt weiter ganz')
  // A-61: Eine Leistungsfläche schaltet die Prüfung nicht mehr stumm ab
  const sq = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }]
  const tr = (x0: number, x1: number, w: number) => ({ layer: 'F.Cu', a: { x: x0, y: 5 }, b: { x: x1, y: 5 }, w, net: 1 })
  const fb: Board = { ...b, tracks: [tr(1, 9, 0.2), tr(9, 25, 0.2), tr(9, 25, 5)], vias: [{ at: { x: 5, y: 5 }, d: 0.6, drill: 0.3, net: 1 }],
    pours: [{ layer: 'F.Cu', net: 1, outline: sq, clearance: 0.2, firm: true } as NonNullable<Board['pours']>[number]], zones: [{ layer: 'F.Cu', net: 1, polys: [sq], filled: true, pour: 0 }] }
  const n = load(fb, 3)
  ok(!!n.area && n.weak.length === 0 && n.open!.tracks.join() === '1' && n.open!.vias.join() === '0', 'Leistungsfläche: dünne Bahn außerhalb und Via sind als „nicht bewertet" genannt, Bahn in der Fläche und breite Bahn nicht')
  const s = trackLoads({ ...fb, rules: setNetCurrent(rules, 'VIN', 3) }, 10, undefined, { nets: new Set([1]), amps: new Map([[0, 2.5]]) }).find(x => x.name === 'VIN')!
  ok(s.weakVias.join() === '0' && s.viaMax!.amps === 2.5 && s.level === 'tight', 'mit Stromverteilung werden auch Vias einer Leistungsfläche bewertet')
  // Bögen zählen mit ihrer Länge: Halbkreis Radius 5
  const arcLoad = load({ ...b, vias: [], tracks: [{ layer: 'F.Cu', a: { x: 0, y: 0 }, m: { x: 5, y: 5 }, b: { x: 0, y: 10 }, w: 0.2, net: 1 }] }, 5)
  ok(Math.abs(arcLoad.weakLen - 5 * Math.PI) < 0.02, `Länge zu schmaler Bögen ${arcLoad.weakLen.toFixed(2)} mm statt Sehne 10 mm`)
}

for (const file of process.argv.slice(2)) {
  if (!existsSync(file)) continue
  const full = importBoard(basename(file), new Uint8Array(readFileSync(file)))
  let r = rulesOf(full)
  const power = netStats(full).filter(s => s.power && Number.isFinite(s.minWidth)).slice(0, 6)
  for (const s of power) r = setNetCurrent(r, s.name, 1)
  const l = trackLoads({ ...full, rules: r })
  console.log(`${basename(file)}: ${l.map(n => `${n.name} ${n.level} (schmalste ${n.minWidth} mm → ${n.minCap.toFixed(2)} A, ${n.weak.length} zu schmal, ${n.weakVias.length} Vias)`).join('; ') || 'keine Versorgungsnetze erkannt'}`)
  ok(l.length === power.length && l.every(n => (n.level === 'weak') === (n.minCap < 1 - 1e-9)), 'Bewertung stimmt mit der schmalsten Stelle überein')
}
console.log(failed ? `\n${failed} FEHLER` : '\nStrom je Leiterbahn: alles in Ordnung')
process.exit(failed ? 1 : 0)
