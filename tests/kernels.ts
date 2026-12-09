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

  console.log(failed ? `\n${failed} Test(s) fehlgeschlagen` : '\nAlle Tests bestanden')
  process.exit(failed ? 1 : 0)
}
main()
