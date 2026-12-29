// Kupfer in EasyEDA stellenweise ändern: einzelne Bahnen, Masse-Vias, Lücken, Breiten und die Übersetzung der Korrekturen.  Start: npx tsx tests/easyedaKupfer.ts
import { badNets, checkWish, closeGaps, copperChange, copperNets, dropSnaps, easeCopper, editCopper, joinPlanes, noteForEasy, padVias, planeLayer, planeNets, stepForEasy, widenTracks } from '../src/core/easyeda/kupfer'
import { runDrc } from '../src/core/drc'
import { critique } from '../src/core/quality/critique'
import { releaseState } from '../src/core/quality/release'
import type { Board, Footprint } from '../src/core/model'
import { importBoard } from '../src/core/importBoard'
import { readFileSync } from 'node:fs'
import { arcsFor } from '../src/core/easyeda/wechsel'
import { netRules, rulesOf } from '../src/core/rules'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const fail = (f: () => unknown): string => { try { f(); return '' } catch (e) { return (e as Error).message } }
const file = 'demo.kicad_pcb'
const whole = importBoard(file, new Uint8Array(readFileSync('resources/' + file))) as Board, rules = rulesOf(whole)

console.log('Einzelne Bahnen und Vias (' + file + ')')
{
  const t = whole.tracks.find(t => !t.m && whole.nets[t.net] && Math.hypot(t.b.x - t.a.x, t.b.y - t.a.y) > 2)!, net = whole.nets[t.net], mid: [number, number] = [(t.a.x + t.b.x) / 2, (t.a.y + t.b.y) / 2]
  const cut = editCopper(whole, { remove: [{ net, at: mid }] }), c = copperChange(whole, cut); ok(c.cut.tracks.includes(t) && !c.add.tracks.length, 'die Bahn an einem Punkt entfernt')
  const back = editCopper(cut, { tracks: c.cut.tracks.map(x => ({ net, layer: x.layer, width: x.w, points: [[x.a.x, x.a.y], [x.b.x, x.b.y]] as [number, number][] })) }); ok(back.tracks.length === whole.tracks.length, 'dieselbe Bahn wieder gezeichnet, ohne Verstoß')
  ok(/schräg/.test(fail(() => editCopper(whole, { tracks: [{ net, layer: t.layer, points: [[1, 1], [4, 2]] }] }))), 'schräg: abgelehnt')
  const other = whole.nets.find((n, i) => n && i !== t.net && whole.tracks.some(x => x.net === i))!
  ok(/Nichts geändert/.test(fail(() => editCopper(whole, { tracks: [{ net: other, layer: t.layer, points: [[t.a.x, t.a.y], [t.b.x, t.b.y]] }] }))), 'Kurzschluss: abgelehnt')
  ok(/gibt es auf der Platine nicht/.test(fail(() => editCopper(whole, { vias: [{ net: 'GIBTSNICHT', x: 1, y: 1 }] }))) && /Lage/.test(fail(() => editCopper(whole, { tracks: [{ net, layer: 'In9.Cu', points: [[1, 1], [2, 1]] }] }))), 'unbekanntes Netz, unbekannte Lage')
  ok(/liegt keine/.test(fail(() => editCopper(whole, { remove: [{ net, area: { x: -90, y: -90, width: 1, height: 1 } }] }))), 'dort liegt nichts')
  {
    // Leere Ecke: Nur die neue Bahn selbst kann hier etwas verletzen
    const corner = [{ x: 300, y: 300 }, { x: 340, y: 300 }, { x: 340, y: 340 }, { x: 300, y: 340 }], v0 = netRules(whole)[t.net].via, b: Board = { ...whole, zones: [], pours: [], footprints: [], outline: [corner], tracks: [], vias: [{ at: { x: 310, y: 310 }, ...v0, net: t.net }] }, layer = 'F.Cu'
    const via = (x: number, y = 310) => fail(() => editCopper(b, { vias: [{ net, x, y }] })), line = (points: [number, number][], width?: number, on = b) => fail(() => editCopper(on, { tracks: [{ net, layer, points, ...(width ? { width } : {}) }] }))
    ok(/übereinander/.test(via(310)) && /auseinander/.test(via(310 + v0.drill + 0.1)) && !via(314), 'Via doppelt oder mit der Bohrung zu nah am eigenen Nachbarn: abgelehnt')
    ok(/zu schmal/.test(line([[320, 320], [325, 320]], 0.05)) && !line([[320, 320], [325, 320]]), 'zu schmale Bahn: abgelehnt')
    ok(/schräg/.test(line([[320, 320], [320.012, 320.0272]])) && /schräg/.test(line([[320, 320], [321, 320.01]])) && /keine Strecke/.test(line([[320, 320], [320, 320]])) && /kürzer/.test(line([[320, 320], [325, 320], [325.0015, 320.0034]])) && !line([[320, 320], [325, 325], [325, 329]]), 'kurze schräge Stummel und Bahnen ohne Länge: abgelehnt')
    const two = { ...b, vias: [...b.vias, { ...b.vias[0], at: { x: 310 + v0.drill + 0.05, y: 310 } }] }; ok(!line([[320, 320], [325, 320]], undefined, two), 'ein vorhandener Mangel anderswo hält nichts auf')
    const arc = { layer, a: { x: 315, y: 320 }, m: { x: 320, y: 315 }, b: { x: 325, y: 320 }, w: 0.2, net: t.net }, r: Board = { ...b, tracks: [arc] }, at = (x: number, y: number) => fail(() => editCopper(r, { remove: [{ net, layer, at: [x, y] }] }))
    ok(!at(320, 315) && /liegt keine/.test(at(320, 320)), 'ein Bogen wird auf dem Bogen getroffen, nicht auf der Sehne')
    const c2 = copperChange(r, { ...r, tracks: [{ ...arc }] }), cut = arcsFor(r, []); ok(!c2.cut.tracks.length && !c2.add.tracks.length && cut.length === 1 && cut[0][1] === 1, 'unveränderte Bögen werden nicht angefasst')
  }
  const wish = (a: Parameters<typeof checkWish>[1]) => fail(() => checkWish(['', 'A', 'B', 'C'], a)); ok(/leer/.test(wish({ pairs: [['', 'A']] })) && /zwei verschiedene/.test(wish({ pairs: [['A', 'A']] })) && /zwei Paaren/.test(wish({ pairs: [['A', 'B'], ['B', 'C']] })) && /leer/.test(wish({ widths: { '': 1 } })) && !wish({ widths: { A: 1 }, pairs: [['A', 'B']] }), 'Angaben zum Verlegen vorher geprüft')
}

console.log('Flächennetze, Breiten, Rundung')
{
  const planes = planeNets(whole); ok(planes.length > 0, 'Netze mit Fläche: ' + planes.join())
  const ids = new Set(planes.map(n => whole.nets.indexOf(n))), bare: Board = { ...whole, tracks: whole.tracks.filter(t => !ids.has(t.net)), vias: whole.vias.filter(v => !ids.has(v.net)) }
  const joined = joinPlanes(bare, { width: () => rules.trackWidth, via: { d: rules.viaDia, drill: rules.viaDrill } }), c = copperChange(bare, joined)
  ok(c.add.vias.length > 0 && [...c.add.tracks, ...c.add.vias].every(x => ids.has(x.net)) && !c.cut.tracks.some(t => !ids.has(t.net)), `Masse angebunden: ${c.add.vias.length} Vias, fremde Netze unberührt`)
  const errors = (b: Board) => runDrc(b).violations.filter(v => v.severity === 'error' && v.kind !== 'open').length; ok(errors(joined) <= errors(bare), 'ohne neuen Verstoß')
  const n = whole.tracks.filter(t => !ids.has(t.net)).sort((a, b) => a.w - b.w)[0], name = whole.nets[n.net], w = widenTracks(whole, { [name]: n.w + 0.3 })
  ok(w.board.tracks.filter(t => t.net === n.net).every(t => t.w >= n.w - 1e-9) && errors(w.board) <= errors(whole) && w.board.tracks.filter(t => t.net !== n.net).every(t => whole.tracks.includes(t)), 'breiter nur, wo Platz ist, sonst nichts verändert')
  {
    const seg = (x0: number, x1: number, w = 0.25) => ({ layer: 'F.Cu', a: { x: x0, y: 100 }, b: { x: x1, y: 100 }, w, net: 1 }), wall = { layer: 'F.Cu', a: { x: 104, y: 100.6 }, b: { x: 106, y: 100.6 }, w: 0.2, net: 2 }
    const b: Board = { ...whole, zones: [], pours: [], footprints: [], vias: [], outline: [[{ x: 80, y: 80 }, { x: 140, y: 80 }, { x: 140, y: 130 }, { x: 80, y: 130 }]], tracks: [seg(95, 100), seg(100, 110), seg(110, 118), wall] }, r = widenTracks(b, { [whole.nets[1]]: 1.2 }), ws = new Set(r.board.tracks.slice(0, 3).map(t => t.w))
    ok(ws.size === 1 && [...ws][0] > 0.4 && [...ws][0] < 0.75 && r.tight.length === 1 && r.board.tracks[3] === wall, 'eine Engstelle: der ganze Leitungszug wird gleichmäßig so breit, wie sie es zulässt: ' + [...ws])
  }
  { const h = { ...whole, zones: [], pours: [], footprints: [], tracks: [], outline: [[{ x: 90, y: 90 }, { x: 130, y: 90 }, { x: 130, y: 130 }, { x: 90, y: 130 }]], vias: [{ at: { x: 100, y: 100 }, d: 0.6, drill: 0.3, net: n.net }, { at: { x: 100.35, y: 100 }, d: 0.6, drill: 0.3, net: n.net }] }; ok(badNets(h).includes(name) && !badNets({ ...h, vias: h.vias.map((v, i) => ({ ...v, at: { x: 100 + 5 * i, y: 100 } })) }).includes(name), 'Bohrungen zu dicht beieinander: Das Netz wird nachgearbeitet')
    const f0 = whole.footprints[0], p0 = f0.pads[0], big = { ...f0, pads: [{ ...p0, num: '', type: 'np_thru' as const, shape: 'circle' as const, at: { x: 100, y: 100 }, local: { x: 0, y: 0 }, rot: 0, size: { x: 3.2, y: 3.2 }, poly: undefined, drill: { d: 3.2 }, net: 0, layers: whole.copperLayers }] } as typeof f0; ok(badNets({ ...h, footprints: [big], vias: [{ ...h.vias[0], at: { x: 101.85, y: 100 } }] }).includes(name), 'auch neben einem Schraubloch') }
  ok(widenTracks(whole, { [name]: 0.05 }).board === whole, 'nie schmaler')
  { const r = widenTracks(whole, { [name]: 1 }, new Set([whole.nets.indexOf(name)])); ok(r.board === whole && r.kept?.join() === name, 'vorhandene Bahnen, die bleiben sollen, werden nicht breiter, und das steht da') }
  ok(copperNets({ ...whole, tracks: [], vias: [{ at: { x: 1, y: 1 }, d: 0.6, drill: 0.3, net: 2 }] }).join() === whole.nets[2], 'ein Netz nur mit Vias zählt als verlegt')
  const need = Math.max(rules.clearance, rules.clearanceStd ?? 0), v = (y: number) => ({ at: { x: 105, y }, d: 0.8, drill: 0.3, net: 2 }), tr = (y: number, net: number) => ({ layer: 'F.Cu', a: { x: 100, y }, b: { x: 110, y }, w: 0.254, net })
  const base: Board = { ...whole, zones: [], pours: [], footprints: [], outline: [[{ x: 90, y: 90 }, { x: 130, y: 90 }, { x: 130, y: 130 }, { x: 90, y: 130 }]], tracks: [tr(100, 1), tr(110, 1), tr(120, 1)], vias: [v(100 + 0.127 + 0.4 + need - 0.002), v(110 + 0.127 + 0.4 + need - 0.05), v(120 + 0.127 + 0.4 + need + 0.02)] }, e = easeCopper(base)
  ok((e.tracks[0].w < 0.2505 && e.tracks[0].w > 0.24 || e.vias[0].d < 0.7965 && e.vias[0].d > 0.78) && [1, 2].every(i => e.tracks[i].w === 0.254 && e.vias[i].d === 0.8) && easeCopper(e) === e, 'Rundungsrest: Bahn oder Via wenige Tausendstel schmaler; ein echter Verstoß bleibt sichtbar')
  { const r = { ...rulesOf(base), trackWidth: 0.127, trackStd: 0.254, viaDia: 0.8 }, s = easeCopper({ ...base, rules: r }); ok(s.tracks[0].w < 0.2505 && s.tracks[0].w >= 0.98 * 0.254 && s.vias[0].d === 0.8, `Bahn genau auf Sollbreite neben einem Via, das nicht kleiner darf: ${s.tracks[0].w} mm`) }
  const f = { ...whole.footprints[0], ref: 'U9', pads: [0, 2].map(x => ({ ...whole.footprints[0].pads[0], num: '9', at: { x: 500 + x, y: 500 }, size: { x: 1, y: 1 }, layers: ['F.Cu'], net: [...ids][0], drill: undefined })) } as unknown as Footprint, g: Board = { ...whole, footprints: [...whole.footprints, f] }, wire = { net: [...ids][0], a: { x: 500, y: 500 }, b: { x: 502, y: 500 } }
  ok(closeGaps(g, [{ ...wire, b: { x: 520, y: 500 } }]).tracks.length === g.tracks.length, 'weite Lücken bleiben offen und damit gemeldet')
  {
    // Kühlpad oben, Fläche innen, ein fremdes Signal quer darunter: Vias nur dort, wo Platz ist; gedreht liegen sie auch im Pad
    const box = (x0: number, y0: number, x1: number, y1: number) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }], gnd = whole.nets.indexOf(planeNets(whole)[0]), sig = whole.nets.findIndex((x, i) => i > 0 && x && i !== gnd), low = whole.copperLayers[whole.copperLayers.length - 1]
    const pad = (at: { x: number; y: number }, x: number, y: number, rot: number) => ({ ...whole.footprints[0].pads[0], num: '43', type: 'smd', shape: 'rect', at, rot, size: { x, y }, layers: ['F.Cu'], net: gnd, drill: undefined, poly: undefined })
    for (const rot of [0, 90]) {
      const b0 = { ...whole, zones: [], outline: [box(300, 300, 340, 340)], pours: [{ ...(whole.pours ?? [])[0], net: gnd, layer: low, outline: box(300.5, 300.5, 339.5, 339.5) }], vias: [], tracks: [{ layer: low, a: { x: 310, y: 319.4 }, b: { x: 330, y: 319.4 }, w: 0.2, net: sig }], footprints: [{ ...whole.footprints[0], ref: 'U9', at: { x: 320, y: 320 }, rot, pads: [pad({ x: 320, y: 320 }, 7.5, 3, rot), pad({ x: 326, y: 326 }, 0.5, 0.5, 0)] }] } as unknown as Board
      const wires = [{ net: gnd, a: { x: 326, y: 326 }, b: { x: 320, y: 320 } }], p = padVias(b0, wires), w = rot ? 3 : 7.5, h = rot ? 7.5 : 3
      ok(p.vias.length > 0 && p.vias.length <= 9 && p.vias.every(v => v.net === gnd && Math.abs(v.at.x - 320) < w / 2 && Math.abs(v.at.y - 320) < h / 2 && Math.abs(v.at.y - 319.4) > v.d / 2 + 0.1), `Kühlpad ${rot}°: ${p.vias.length} Vias im Pad, das Signal darunter bleibt frei`)
      ok(padVias(p, wires).vias.length === p.vias.length && padVias(b0, []).vias.length === 0, 'angebundene Pads bekommen keine weiteren')
    }
    const four = { ...whole, copperLayers: ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu'], pours: [{ ...(whole.pours ?? [])[0], net: sig, layer: 'In1.Cu' }, { ...(whole.pours ?? [])[0], net: gnd, layer: 'In2.Cu' }] } as Board
    ok(planeLayer(four)?.index === 1 && planeLayer(four)?.net === whole.nets[gnd] && planeLayer(whole) === null && planeLayer({ ...four, pours: [] }) === null, 'Masselage innen: Masse vor anderen Netzen, erst ab vier Lagen')
    {
      // Unter dem Pad liegt überall fremdes Kupfer: schnell aufgeben statt jede Stelle voll zu prüfen
      const b1 = { ...whole, zones: [], outline: [box(300, 300, 340, 340)], pours: [{ ...(whole.pours ?? [])[0], net: gnd, layer: low, outline: box(300.5, 300.5, 339.5, 339.5) }], vias: [], tracks: Array.from({ length: 20 }, (_, i) => ({ layer: low, a: { x: 310, y: 315 + i * 0.5 }, b: { x: 330, y: 315 + i * 0.5 }, w: 0.2, net: sig })), footprints: [{ ...whole.footprints[0], ref: 'U9', at: { x: 320, y: 320 }, rot: 0, pads: [pad({ x: 320, y: 320 }, 7.5, 3, 0)] }] } as unknown as Board, at = Date.now()
      ok(!padVias(b1, [{ net: gnd, a: { x: 320, y: 320 }, b: { x: 326, y: 326 } }]).vias.length && Date.now() - at < 1500, 'kein Platz: ohne Via und ohne lange Suche')
    }
    const t0 = whole.tracks.find(t => !t.m && t.w >= 0.15 && Math.hypot(t.b.x - t.a.x, t.b.y - t.a.y) > 2)!, stub = { ...t0, b: { x: t0.a.x + 0.026, y: t0.a.y + 0.003 } }, long = { ...t0, b: { x: t0.a.x + 0.3, y: t0.a.y + 0.05 } }, c = dropSnaps({ ...whole, tracks: [...whole.tracks, stub, long] })
    ok(!c.tracks.includes(stub) && c.tracks.includes(long) && c.tracks.length === dropSnaps(whole).tracks.length + 1 && runDrc(c).airwires.length === runDrc(whole).airwires.length, 'Rastreste fallen weg, echte schräge Bahnen bleiben und damit gemeldet')
    const alone = { ...whole, zones: [], pours: [], vias: [], outline: [box(300, 300, 340, 340)], footprints: [], tracks: [{ layer: 'F.Cu', a: { x: 310, y: 310 }, b: { x: 312, y: 310 }, w: 0.2, net: sig }, { layer: 'F.Cu', a: { x: 312, y: 310 }, b: { x: 312.03, y: 310.004 }, w: 0.2, net: sig }, { layer: 'F.Cu', a: { x: 312.03, y: 310.004 }, b: { x: 314, y: 310.004 }, w: 0.2, net: sig }] } as unknown as Board
    ok(dropSnaps(alone).tracks.length === 2, 'überdeckte Nahtstelle: der Rest fällt weg')
  }
}

console.log('Korrekturen für EasyEDA')
{
  const s = stepForEasy([{ tool: 'place_parts', args: { items: [{ refs: ['C1'], x: 3, y: 4, rotation: 90 }] } }, { tool: 'set_net_rules', args: { rules: [{ nets: ['VCC'], width: 0.4 }] } }, { tool: 'reroute_nets', args: { nets: ['VCC'] } }, { tool: 'route_all', args: { nets: ['GND'] } }])
  ok(JSON.stringify(s?.args) === '{"clear":["VCC","GND"],"place":[{"ref":"C1","x":3,"y":4,"rotation":90}],"route":{"widths":{"VCC":0.4},"keep":true}}', 'Umsetzen, Breite und Neuverlegen in einem Aufruf')
  ok(stepForEasy([{ tool: 'auto_place', args: {} }, { tool: 'route_all', args: {} }]) === undefined && stepForEasy([]) === undefined, 'was es dort nicht gibt, wird nicht erfunden')
  const names = /place_parts|reroute_nets|route_all|check_layout|run_checks|add_track|remove_tracks|add_pour|auto_place|set_layers|snapshot|(?<!easyeda_)schematic_/
  ok(noteForEasy('mit schematic_apply ergänzen, dann add_via') === 'mit easyeda_schematic ergänzen, dann easyeda_board vias', 'Werkzeugnamen in Hinweisen passen zu EasyEDA')
  const bare = { ...whole, tracks: whole.tracks.slice(0, 5), vias: [] }, left = [whole, bare].flatMap(b => critique(b, releaseState(b), { limit: 30 }).items.map(i => noteForEasy(i.note ?? ''))).filter(t => names.test(t))
  ok(!left.length, 'Hinweise nennen keine Werkzeuge von BoardLab: ' + left.slice(0, 2).join(' | '))
}
console.log(failed ? `\n${failed} Fehler` : '\nalles in Ordnung'); process.exit(failed ? 1 : 0)
