// Rechenzeiten der Löser an echten Projekten messen: npx tsx tools/bench.ts <datei> [<datei> …]
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { importBoard } from '../src/core/importBoard'
import { simulateThermal, defaultThermalSettings } from '../src/core/thermal/solver'
import { simulateCurrent } from '../src/core/current/solver'
import { simulateBoard, emptyConfig } from '../src/core/circuit/build'
import { classify } from '../src/core/packages'
import { runDrc } from '../src/core/drc'
import { runChecks } from '../src/core/checks'
import { refillZones } from '../src/core/edit/pour'
import { routeAll } from '../src/core/edit/routeAll'
import type { Board } from '../src/core/model'

const time = <T>(f: () => T): [T | undefined, number, string?] => {
  const t = performance.now()
  try { const r = f(); return [r, performance.now() - t] } catch (e) { return [undefined, performance.now() - t, String((e as Error).message).slice(0, 60)] }
}

async function main() {
  for (const file of process.argv.slice(2)) {
    let b0: Board, tImp: number
    try { [b0, tImp] = await (async () => { const t = performance.now(); const b = await importBoard(basename(file), new Uint8Array(readFileSync(file))); return [b as Board, performance.now() - t] as const })() } catch (e) { console.log(`
=== ${basename(file)}: nicht lesbar – ${(e as Error).message}`); continue }
    const b = b0
    console.log(`\n=== ${basename(file)}: ${b.footprints.length} Bauteile, ${b.tracks.length} Bahnen, ${b.vias.length} Vias, ${b.zones?.length ?? 0} Flächen, ${b.nets.length} Netze · Import ${tImp.toFixed(0)} ms`)
    const row = (name: string, r: [unknown, number, string?]) => console.log(`  ${name.padEnd(26)} ${r[1].toFixed(0).padStart(7)} ms${r[2] ? '  (' + r[2] + ')' : ''}`)
    const powers = b.footprints.filter(f => /^(U|Q|D|L)\d/.test(f.ref)).slice(0, 12).map(f => ({ ref: f.ref, power: 0.2 }))
    row('Thermik (80 Bilder)', time(() => simulateThermal(b, powers, defaultThermalSettings)))
    // größtes Netz mit Kupfer: Quelle am ersten, Last am letzten Pad
    const pads = new Map<number, { ref: string, pad: string }[]>()
    for (const f of b.footprints) for (const p of f.pads) if (p.net > 0) { const a = pads.get(p.net) ?? []; a.push({ ref: f.ref, pad: p.num }); pads.set(p.net, a) }
    const big = [...pads].filter(([n]) => !/gnd/i.test(b.nets[n])).sort((x, y) => y[1].length - x[1].length)[0]
    if (big) { const [n, ps] = big; row(`Strom (${b.nets[n]}, ${ps.length} Pads)`, time(() => simulateCurrent(b, b.nets[n], [{ ...ps[0], role: 'source', current: 0 }, { ...ps[ps.length - 1], role: 'load', current: 1 }]))) }
    const pkgs = new Map(b.footprints.map(f => [f.ref, classify(f)]))
    row('Schaltungssimulation', time(() => simulateBoard(b, pkgs, {}, emptyConfig())))
    row('DRC', time(() => runDrc(b)))
    row('Prüfung (runChecks)', time(() => runChecks(b)))
    row('Kupferflächen füllen', time(() => refillZones(b)))
    if (process.env.ROUTE) row('Autorouter (alles neu)', time(() => routeAll({ ...b, tracks: [], vias: [] }, { width: () => 0.25, via: { d: 0.6, drill: 0.3 }, passes: 1 })))
  }
}
main()
