// Rust-Rechenkerne (native/kernels, als WebAssembly eingebettet) gegen ihre TypeScript-Fassung: gleiche Eingaben müssen
// bitgenau dieselben Ergebnisse liefern – sonst würde der Wechsel die Platinen verändern.
//   npx tsx tests/kernels.ts
import { importBoard } from '../src/core/importBoard'
import { demoKicadPcb } from '../src/core/demo'
import { buildRouteGrid, findPath } from '../src/core/edit/pathfind'
import { routeAll } from '../src/core/edit/routeAll'
import { analyzeCopper, checkLayout, netAirwires } from '../src/core/edit/copper'
import { runDrc } from '../src/core/drc'
import { kernels } from '../src/core/native/kernels'
import { WASM_SHA } from '../src/core/native/kernels.wasm.gen'
import { simulateThermal, defaultThermalSettings, type HeatMap, type ThermalSettings } from '../src/core/thermal/solver'
import { simulateCurrent, defaultCurrentSettings, type CurrentTerminal } from '../src/core/current/solver'
import { simulateNets } from '../src/core/current/flow'
import type { Board, Vec2 } from '../src/core/model'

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

  console.log('=== Thermik: Rust-Zeitschritte = TypeScript (bitgenau, auch Fortschritt und Zwischenbilder)')
  {
    const powers = [{ ref: 'Q1', power: 1.2 }, { ref: 'Q2', power: 1.2 }, { ref: 'R1', power: 0.9 }, { ref: 'U2', power: 0.7, ra: 60 }, { ref: 'U1', power: 0.15 }]
    const mota = simulateCurrent(board, 'MOTA', [{ ref: 'Q1', pad: '2', role: 'source', current: 0 }, { ref: 'J5', pad: '1', role: 'load', current: 10 }])
    const heat: HeatMap[] = [{ ox: mota.ox, oy: mota.oy, dx: mota.dx, nx: mota.nx, ny: mota.ny, data: mota.heat }]
    const cases: [string, typeof powers, ThermalSettings, HeatMap[]][] = [
      ['Demo ohne Quellen', [], { ...defaultThermalSettings, frames: 20 }, []],
      ['Wärmequellen + Stromwärme', powers, { ...defaultThermalSettings }, heat],
      ['Lüfter, Gehäuse, 2 oz', powers, { ...defaultThermalSettings, cooling: 'forced', airSpeed: 2, enclosure: true, outerCopperOz: 2, frames: 12, duration: 300 }, heat],
      ['grobes Raster (Restlinien)', powers, { ...defaultThermalSettings, maxCells: 50, frames: 6 }, []],
    ]
    for (const [name, pw, st, hm] of cases) {
      const prog: number[][] = []
      const [a, b, ta, tb] = both(() => { const l: number[] = []; prog.push(l); return simulateThermal(board, pw, st, f => l.push(f), hm) })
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

  console.log(failed ? `\n${failed} Test(s) fehlgeschlagen` : '\nAlle Tests bestanden')
  process.exit(failed ? 1 : 0)
}
main()
