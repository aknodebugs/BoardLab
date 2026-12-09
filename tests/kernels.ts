// Rust-Rechenkerne (native/kernels, als WebAssembly eingebettet) gegen ihre TypeScript-Fassung: gleiche Eingaben müssen
// bitgenau dieselben Ergebnisse liefern – sonst würde der Wechsel die Platinen verändern.
//   npx tsx tests/kernels.ts
import { importBoard } from '../src/core/importBoard'
import { demoKicadPcb } from '../src/core/demo'
import { autoRouteNet, buildRouteGrid, fanoutPads, findPath } from '../src/core/edit/pathfind'
import { clearFillMemo, refillZones } from '../src/core/edit/pour'
import { routeAll } from '../src/core/edit/routeAll'
import { analyzeCopper, checkLayout, netAirwires } from '../src/core/edit/copper'
import { runDrc } from '../src/core/drc'
import { kernels } from '../src/core/native/kernels'
import { WASM_SHA } from '../src/core/native/kernels.wasm.gen'
import { simulateThermal, defaultThermalSettings, type HeatMap, type ThermalSettings } from '../src/core/thermal/solver'
import { simulateCurrent, defaultCurrentSettings, type CurrentTerminal } from '../src/core/current/solver'
import { simulateNets } from '../src/core/current/flow'
import type { Board, Vec2 } from '../src/core/model'
import { dcWave, squareWave, type SimNetlist } from '../src/core/sim/netlist'
import { runSim } from '../src/core/sim/run'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const G = globalThis as { BOARDLAB_NO_WASM?: boolean }
/** dieselbe Rechnung einmal mit Rust-Kern und einmal in TypeScript */
function both<T>(f: () => T): [T, T, number, number] {
  G.BOARDLAB_NO_WASM = false; let t = performance.now(); const a = f(); const ta = performance.now() - t
  G.BOARDLAB_NO_WASM = true; t = performance.now(); const b = f(); const tb = performance.now() - t
  G.BOARDLAB_NO_WASM = false
  return [a, b, ta, tb]
}

/** Erster Unterschied (null = gleich): tiefer Vergleich, Zahlenfelder Byte für Byte (bitgenau); Rechenzeit `ms` bleibt außen vor */
function differs(a: unknown, b: unknown, path = ''): string | null {
  if (ArrayBuffer.isView(a) && ArrayBuffer.isView(b)) {
    const x = new Uint8Array(a.buffer, a.byteOffset, a.byteLength), y = new Uint8Array(b.buffer, b.byteOffset, b.byteLength)
    if (a.constructor !== b.constructor || x.length !== y.length) return path + ': Feldtyp/Länge'
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return `${path}[${Math.floor(i / (a as Float64Array).BYTES_PER_ELEMENT)}]: ${(a as Float64Array)[Math.floor(i / (a as Float64Array).BYTES_PER_ELEMENT)]} ≠ ${(b as Float64Array)[Math.floor(i / (b as Float64Array).BYTES_PER_ELEMENT)]}`
    return null
  }
  if (typeof a === 'number' && typeof b === 'number') return Object.is(a, b) ? null : `${path}: ${a} ≠ ${b}`
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const ka = Object.keys(a).filter(k => k !== 'ms'), kb = Object.keys(b).filter(k => k !== 'ms')
    if (ka.join() !== kb.join()) return path + ': Schlüssel'
    for (const k of ka) { const d = differs((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], path + '.' + k); if (d) return d }
    return null
  }
  return a === b ? null : `${path}: ${String(a)} ≠ ${String(b)}`
}

async function main() {
  console.log(`=== Kern geladen (wasm ${WASM_SHA})`)
  ok(!!kernels(), 'WebAssembly-Modul lädt in Node')

  const board: Board = await importBoard('demo.kicad_pcb', new TextEncoder().encode(demoKicadPcb()))
  const bare: Board = { ...board, tracks: [], vias: [] }

  console.log('=== Wegsuche (A*) Punkt für Punkt')
  const nets = [...new Set(bare.footprints.flatMap(f => f.pads.map(p => p.net)))].filter(n => n > 0).slice(0, 8)
  let same = 0, total = 0, found = 0
  for (const net of nets) {
    const g = buildRouteGrid(bare, net, 0.25, { d: 0.6, drill: 0.3 })
    const pads = bare.footprints.flatMap(f => f.pads.filter(p => p.net === net).map(p => p.at as Vec2))
    for (let i = 1; i < pads.length; i++) {
      for (const opt of [{ vias: true }, { vias: true, window: 4 }, { vias: false, diagFirst: true }]) {
        const [a, b] = both(() => findPath(g, pads[0], ['F.Cu'], pads[i], ['F.Cu', 'B.Cu'], opt))
        total++; if (JSON.stringify(a) === JSON.stringify(b)) same++; if (a) found++
      }
    }
  }
  ok(total > 10 && same === total, `${same} von ${total} Suchen gleich (${found} mit Weg)`)

  console.log('=== Rasteraufbau (Sperrkarten): Rust = TypeScript, Byte für Byte')
  {
    // dazu eine Platine mit allem, was der Rasteraufbau kennt: vier Lagen, Ausschnitt, Sperrbereich, Bogen, feste Fläche
    const bb = board.bbox, c = { x: (bb.minX + bb.maxX) / 2, y: (bb.minY + bb.maxY) / 2 }
    const sq = (m: Vec2, h: number): Vec2[] => [{ x: m.x - h, y: m.y - h }, { x: m.x + h, y: m.y - h }, { x: m.x + h, y: m.y + h }, { x: m.x - h, y: m.y + h }]
    const rich: Board = {
      ...board, copperLayers: ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu'],
      outline: [board.outline[0], sq(c, 1.5)],
      pourCutouts: [{ layer: '*', poly: sq({ x: c.x + 6, y: c.y - 4 }, 2), keepout: true }, { layer: 'B.Cu', poly: sq({ x: c.x - 7, y: c.y + 3 }, 1.2), keepout: true }],
      pours: board.pours?.map(p => ({ ...p, firm: true })),
      tracks: [...board.tracks, { layer: 'F.Cu', a: { x: c.x - 8, y: c.y }, m: { x: c.x - 5, y: c.y - 3 }, b: { x: c.x - 2, y: c.y }, w: 0.3, net: 2 }, { layer: 'In1.Cu', a: { x: c.x - 9, y: c.y + 5 }, b: { x: c.x + 9, y: c.y + 6.3 }, w: 0.2, net: 3 }],
    }
    let same = 0, total = 0, tr = 0, tt = 0
    for (const [name, b] of [['Demo', board], ['Demo ohne Kupfer', bare], ['vier Lagen, Ausschnitt, Sperrbereiche, Bogen', rich]] as [string, Board][]) {
      for (const net of [0, ...nets.slice(0, 6)]) for (const [w, via, own] of [[0.25, { d: 0.6, drill: 0.3 }, true], [0.4, undefined, true], [0.3, { d: 0.8, drill: 0.4 }, false]] as const) {
        const [a, d, ta, tb] = both(() => { const g = buildRouteGrid(b, net, w, via, undefined, own); return { blocked: g.blocked, viaBlocked: g.viaBlocked, nx: g.nx, ny: g.ny } })
        tr += ta; tt += tb; total++
        const e = differs(a, d); if (!e) same++; else console.log(`    ${name}, Netz ${net}, w ${w}: ${e}`)
      }
    }
    ok(total >= 60 && same === total, `${same} von ${total} Rastern gleich (alle Lagen und Via-Karte) · Rust ${tr.toFixed(0)} ms, TypeScript ${tt.toFixed(0)} ms`)
    // Raster wechseln: Das zuletzt gebaute liegt schon im Speicher der Suche, die anderen müssen neu hinein
    const pads = (n: number) => bare.footprints.flatMap(f => f.pads.filter(p => p.net === n).map(p => p.at as Vec2))
    const [p1, p2] = both(() => {
      const g1 = buildRouteGrid(bare, nets[0], 0.25, { d: 0.6, drill: 0.3 }), g2 = buildRouteGrid(bare, nets[1], 0.25, { d: 0.6, drill: 0.3 })
      const f = (g: typeof g1, n: number) => findPath(g, pads(n)[0], ['F.Cu'], pads(n)[1], ['F.Cu', 'B.Cu'], { vias: true })
      return [f(g2, nets[1]), f(g1, nets[0]), f(g2, nets[1]), f(buildRouteGrid(bare, nets[2], 0.3), nets[2])]
    })
    ok(JSON.stringify(p1) === JSON.stringify(p2) && p1.filter(Boolean).length >= 2, 'Wechsel zwischen Rastern: gleiche Wege')
    // schmaler Notbehelf mit Sollbreite (zwei Raster je Netz) und Vias, die die Via-Karte nachträglich ändern
    const [r1, r2] = both(() => nets.slice(0, 4).map(n => { const r = autoRouteNet(bare, n, { w: 0.2, full: 0.5, via: { d: 0.6, drill: 0.3 } }); return [r.board.tracks, r.board.vias, r.routed, r.open] }))
    ok(JSON.stringify(r1) === JSON.stringify(r2), `autoRouteNet mit Sollbreite: gleich (${r1.map(x => x[2]).join('/')} verlegt)`)
    const gnd = board.pours?.[0]?.net ?? 1
    const [f1, f2] = both(() => { const r = fanoutPads({ ...bare, pours: board.pours }, gnd, { w: 0.3, via: { d: 0.6, drill: 0.3 } }); return [r.board.tracks, r.board.vias, r.added, r.failed] })
    ok(JSON.stringify(f1) === JSON.stringify(f2), `fanoutPads: gleich (${f1[2]} Vias)`)
  }

  console.log('=== Unerreichbares Ziel: eingeschlossen → beide ohne Weg')
  {
    const g = buildRouteGrid(bare, nets[0], 0.25, { d: 0.6, drill: 0.3 })
    // Ziel mitten in einem fremden Pad (gesperrt): kein Weg
    const foreign = bare.footprints.flatMap(f => f.pads).find(p => p.net > 0 && p.net !== nets[0])!
    const from = bare.footprints.flatMap(f => f.pads).find(p => p.net === nets[0])!.at
    const [a, b] = both(() => findPath(g, from, ['F.Cu'], foreign.at, ['F.Cu'], { vias: false }))
    ok(a === null && b === null, 'kein Weg in beiden Fassungen')
  }

  console.log('=== Kupferanalyse: Paare, Luftlinien, DRC')
  {
    const [a, b] = both(() => analyzeCopper(board, 0.15))
    ok(JSON.stringify(a) === JSON.stringify(b) && a.pairs.length > 10, `analyzeCopper: ${a.pairs.length} Paare gleich`)
    const [c, d] = both(() => analyzeCopper(board, 0.5, true, n => 0.2 + (n % 3) * 0.1))
    ok(JSON.stringify(c) === JSON.stringify(d), `mit Abstand je Netz (wie DRC): ${c.pairs.length} Paare gleich`)
    const [e, f] = both(() => runDrc(board).violations)
    ok(JSON.stringify(e) === JSON.stringify(f), `DRC: ${e.length} Meldungen gleich`)
    // Luftlinien nur aus dem eigenen Kupfer = Luftlinien aus der ganzen Platine (Halbfertig: einige Bahnen entfernt)
    const half: Board = { ...board, tracks: board.tracks.filter((_, i) => i % 3) }
    const all = checkLayout(half).airwires
    const nets2 = [...new Set(all.map(w => w.net))]
    ok(nets2.length > 2 && nets2.every(n => JSON.stringify(netAirwires(half, n)) === JSON.stringify(all.filter(w => w.net === n))),
      `netAirwires = checkLayout je Netz (${nets2.length} Netze, ${all.length} Luftlinien)`)
  }

  console.log('=== Ganze Platine verlegen: Rust und TypeScript identisch')
  const [ra, rb, ta, tb] = both(() => routeAll(bare, { width: () => 0.25, via: { d: 0.6, drill: 0.3 }, passes: 2 }))
  ok(JSON.stringify([ra.board.tracks, ra.board.vias]) === JSON.stringify([rb.board.tracks, rb.board.vias]),
    `gleiche Bahnen (${ra.board.tracks.length}) und Vias (${ra.board.vias.length}) · Rust ${ta.toFixed(0)} ms, TypeScript ${tb.toFixed(0)} ms`)

  console.log('=== Kupferflächen: gemerkte Füllung = frisch gerechnet')
  {
    const J = (r: ReturnType<typeof refillZones>) => JSON.stringify([r.board.zones, r.islandsRemoved, r.pours])
    const steps: [string, Board][] = [['Demo', board], ['ohne jede 3. Bahn', { ...board, tracks: board.tracks.filter((_, i) => i % 3) }],
      ['ohne Vias', { ...board, vias: [] }], ['Bahnen oben verändert', { ...board, tracks: board.tracks.filter((t, i) => t.layer !== 'F.Cu' || i % 2) }], ['wieder wie vorher', board]]
    let same = 0, hits = 0
    clearFillMemo()
    for (const [, b] of steps) {
      const t = performance.now(); const a = refillZones(b); const ta = performance.now() - t
      clearFillMemo(); const c = refillZones(b)
      if (J(a) === J(c)) same++
      // gleich noch einmal: kommt ganz aus dem Speicher
      const t2 = performance.now(); const d = refillZones(b); if (J(d) === J(c) && performance.now() - t2 <= ta) hits++
    }
    ok(same === steps.length && hits >= 1, `${same} von ${steps.length} Ständen gleich (mit und ohne gemerkte Füllungen)`)
  }

  console.log('=== Thermik: Rust-Zeitschritte = TypeScript (bitgenau, auch Fortschritt und Zwischenbilder)')
  {
    const powers = [{ ref: 'Q1', power: 1.2 }, { ref: 'Q2', power: 1.2 }, { ref: 'R1', power: 0.9 }, { ref: 'U2', power: 0.7, ra: 60 }, { ref: 'U1', power: 0.15 }]
    const mota = simulateCurrent(board, 'MOTA', [{ ref: 'Q1', pad: '2', role: 'source', current: 0 }, { ref: 'J5', pad: '1', role: 'load', current: 10 }])
    const heat: HeatMap[] = [{ ox: mota.ox, oy: mota.oy, dx: mota.dx, nx: mota.nx, ny: mota.ny, data: mota.heat }]
    // Lagenmodell mit drei Feldern: vier Lagen, Innenlage mit Fläche, Bauteil auf der Unterseite, Wärme je Lage
    const bb = board.bbox
    const four: Board = {
      ...board, copperLayers: ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu'], copperThickness: { ...board.copperThickness, 'In1.Cu': 0.0152, 'In2.Cu': 0.0152 },
      zones: [...board.zones, { layer: 'In1.Cu', net: 1, polys: [[{ x: bb.minX + 2, y: bb.minY + 2 }, { x: bb.maxX - 2, y: bb.minY + 2 }, { x: bb.maxX - 2, y: bb.maxY - 2 }, { x: bb.minX + 2, y: bb.maxY - 2 }]], filled: true }],
      footprints: board.footprints.map(f => f.ref === 'R1' ? { ...f, side: 'bottom' as const } : f)
    }
    const perLayer: HeatMap[] = mota.layers.map(l => ({ ox: mota.ox, oy: mota.oy, dx: mota.dx, nx: mota.nx, ny: mota.ny, data: l.heat!, layer: l.layer }))
    const cases: [string, Board, typeof powers, ThermalSettings, HeatMap[]][] = [
      ['2D-Modell, Demo ohne Quellen', board, [], { ...defaultThermalSettings, model: '2d', frames: 20 }, []],
      ['2D-Modell, Wärmequellen + Stromwärme', board, powers, { ...defaultThermalSettings, model: '2d' }, heat],
      ['2D-Modell, Lüfter, Gehäuse, 2 oz', board, powers, { ...defaultThermalSettings, model: '2d', cooling: 'forced', airSpeed: 2, enclosure: true, outerCopperOz: 2, frames: 12, duration: 300 }, heat],
      ['2D-Modell, grobes Raster (Restlinien)', board, powers, { ...defaultThermalSettings, model: '2d', maxCells: 50, frames: 6 }, []],
      ['Lagen (2 Felder), Wärmequellen + Stromwärme je Lage', board, powers, { ...defaultThermalSettings }, perLayer],
      ['Lagen (2 Felder), Lüfter, Gehäuse, 2 oz, Wärme ohne Lage', board, powers, { ...defaultThermalSettings, cooling: 'forced', airSpeed: 2, enclosure: true, outerCopperOz: 2, frames: 12, duration: 300 }, heat],
      ['Lagen (2 Felder), grobes Raster (Restlinien)', board, powers, { ...defaultThermalSettings, maxCells: 50, frames: 6 }, []],
      ['Lagen (3 Felder), 4 Lagen, Bauteil unten', four, powers, { ...defaultThermalSettings, frames: 20 }, perLayer],
      ['Lagen (3 Felder), starke Kopplung, grobes Raster', four, powers, { ...defaultThermalSettings, frames: 6, zCouple: 1e4, maxCells: 300 }, heat],
    ]
    for (const [name, bd, pw, st, hm] of cases) {
      const prog: number[][] = []
      const [a, b, ta, tb] = both(() => { const l: number[] = []; prog.push(l); return simulateThermal(bd, pw, st, f => l.push(f), hm) })
      const d = differs(a, b)
      ok(!d && a.frames.length === st.frames + 1 && JSON.stringify(prog[0]) === JSON.stringify(prog[1]) && prog[0][prog[0].length - 1] === 1,
        `${name}: ${a.nx}×${a.ny}, ${a.frames.length} Bilder, stationär max. ${a.steadyMax.toFixed(3)} °C, ${prog[0].length} Fortschrittsmeldungen – gleich${d ? ' – ' + d : ''} · Rust ${ta.toFixed(0)} ms, TypeScript ${tb.toFixed(0)} ms`)
    }
  }

  console.log('=== Strom: Rust-Löser = TypeScript (bitgenau)')
  {
    const [a, b, ta, tb] = both(() => simulateCurrent(board, 'MOTA', [{ ref: 'Q1', pad: '2', role: 'source', current: 0 }, { ref: 'J5', pad: '1', role: 'load', current: 10 }]))
    const d = differs(a, b)
    ok(!d && a.iterations > 10, `MOTA 10 A: ${a.cells} Zellen, ${a.iterations} Schritte, Abfall ${(a.loads[0].drop * 1e3).toFixed(2)} mV – gleich${d ? ' – ' + d : ''} · Rust ${ta.toFixed(0)} ms, TypeScript ${tb.toFixed(0)} ms`)
    // Netze mit Lagenverbindungen (Vias, Durchsteck-Pads), Quelle und mehreren Lasten
    const padsOf = new Map<number, { ref: string; pad: string }[]>()
    for (const f of board.footprints) for (const p of f.pads) if (p.net > 0 && p.num) { const l = padsOf.get(p.net) ?? []; l.push({ ref: f.ref, pad: p.num }); padsOf.set(p.net, l) }
    const viaNets = new Set(board.vias.map(v => v.net))
    const picked = [...padsOf].filter(([n, l]) => l.length >= 3 && viaNets.has(n)).sort((x, y) => y[1].length - x[1].length).slice(0, 3)
    const terms: Record<string, CurrentTerminal[]> = {}
    for (const [n, l] of picked) terms[board.nets[n]] = [{ ...l[0], role: 'source', current: 0 }, ...l.slice(1).map((p, i) => ({ ...p, role: 'load' as const, current: 0.1 + 0.05 * i }))]
    const prog: number[][] = []
    const [c, e, tc, te] = both(() => { const l: number[] = []; prog.push(l); return simulateNets(board, terms, Object.keys(terms), { ...defaultCurrentSettings, copperTemp: 60 }, f => l.push(f)) })
    const d2 = differs(c, e)
    ok(picked.length >= 2 && !d2 && c.results.length === picked.length && c.results.every(r => r.iterations > 10),
      `simulateNets ${Object.keys(terms).join(', ')} (mit Vias, ${c.results.map(r => r.loads.length).join('/')} Lasten, ${c.results.map(r => r.iterations).join('/')} Schritte) – gleich${d2 ? ' – ' + d2 : ''} · Rust ${tc.toFixed(0)} ms, TypeScript ${te.toFixed(0)} ms`)
    ok(prog[0].length > 3 && JSON.stringify(prog[0]) === JSON.stringify(prog[1]), `Fortschritt gleich (${prog[0].length} Meldungen)`)
  }

  console.log('=== Schaltungslöser: Rust = TypeScript (bitgenau)')
  {
    const nl: SimNetlist = { nodes: ['0', 'in', 'sw', 'out', 'g', 'd', 'rail'], elems: [
      { t: 'V', ref: 'V1', a: 1, b: 0, wave: dcWave(12), rs: 0.02 },
      { t: 'SW', ref: 'Q1', a: 1, b: 2, cp: 0, cn: 0, ron: 0.05, roff: 1e9, vth: 0, mode: 'pwm', f: 100e3, duty: 0.45, delay: 0, pmos: false },
      { t: 'D', ref: 'D1', a: 0, k: 2, is: 1e-14, n: 1, vt: 0.025852 }, { t: 'L', ref: 'L1', a: 2, b: 3, l: 100e-6, rs: 0.02 }, { t: 'C', ref: 'C1', a: 3, b: 0, c: 22e-6 }, { t: 'R', ref: 'RL', a: 3, b: 0, r: 10 },
      { t: 'REG', ref: 'U1', in: 3, out: 6, gnd: 0, vset: 3.3, dropout: 0.3, iq: 0.004, eff: 1, kind: 'ldo', rout: 0.05 },
      { t: 'V', ref: 'VG', a: 4, b: 0, wave: squareWave(0, 3.3, 2000, 0.4), rs: 0 }, { t: 'R', ref: 'R1', a: 6, b: 5, r: 33 },
      { t: 'SW', ref: 'Q2', a: 5, b: 0, cp: 4, cn: 0, ron: 0.2, roff: 1e9, vth: 2, mode: 'ctrl', f: 0, duty: 0, delay: 0, pmos: false }, { t: 'C', ref: 'C2', a: 6, b: 0, c: 10e-6 }] }
    for (const method of [1, 2] as const) {
      const [a, b, ta, tb] = both(() => runSim(nl, { tstop: 2e-3, method, uic: true }, [3, 5, 6, 7 + 6], true))
      const d = differs({ ...a, engine: 0 }, { ...b, engine: 0 })
      ok(!d && a.t.length > 100, `${method === 1 ? 'Backward-Euler' : 'Trapez'}: Abwärtswandler + Regler + MOSFET, ${a.t.length} Zeitpunkte, ${a.stats[1]} abgelehnte Schritte – gleich${d ? ' – ' + d : ''} · Rust ${ta.toFixed(0)} ms, TypeScript ${tb.toFixed(0)} ms`)
    }
    const [a, b] = both(() => runSim(nl, { tstop: 0 }, [3, 5, 6], true))
    ok(!differs({ ...a, engine: 0 }, { ...b, engine: 0 }), 'Arbeitspunkt – gleich')
  }


  console.log(failed ? `\n${failed} Test(s) fehlgeschlagen` : '\nAlle Tests bestanden')
  process.exit(failed ? 1 : 0)
}
main()
