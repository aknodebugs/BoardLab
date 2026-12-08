// Laufzeiten der rechenintensiven Schritte messen:  npx tsx tools/perf.ts [Platinendateien …]
// Ohne Argument: Demo-Platine und der Entwurf eines mittelgroßen Auftrags. Gemessen wird, was die Oberfläche bei jeder
// Änderung bzw. auf Knopfdruck rechnet: Regelprüfung, Flächen neu füllen, alle Verbindungen verlegen.
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { importBoard } from '../src/core/importBoard'
import { importKicadPcb } from '../src/core/kicad/importPcb'
import { demoKicadPcb } from '../src/core/demo'
import { runDrc } from '../src/core/drc'
import { refillZones } from '../src/core/edit/pour'
import { routeAll } from '../src/core/edit/routeAll'
import { netRules, rulesOf } from '../src/core/rules'
import type { Board } from '../src/core/model'

const time = <T>(f: () => T): [T, number] => { const t = performance.now(); const r = f(); return [r, performance.now() - t] }
const pads = (b: Board) => b.footprints.reduce((n, f) => n + f.pads.length, 0)

function measure(name: string, b: Board) {
  console.log(`\n${name}: ${b.footprints.length} Bauteile, ${pads(b)} Pads, ${b.tracks.length} Bahnstücke, ${b.vias.length} Vias, ${b.copperLayers.length} Lagen, ${b.pours?.length ?? 0} Flächen`)
  runDrc(b) // Aufwärmen (JIT)
  const ds: number[] = []
  for (let i = 0; i < 3; i++) ds.push(time(() => runDrc(b))[1])
  const [drc] = time(() => runDrc(b))
  console.log(`  Regelprüfung      ${Math.min(...ds).toFixed(0).padStart(6)} ms  (${drc.violations.length} Befunde, ${drc.airwires.length} offen)`)
  if (b.pours?.length) { const [, ms] = time(() => refillZones(b)); console.log(`  Flächen füllen    ${ms.toFixed(0).padStart(6)} ms`) }
  const rules = rulesOf(b), nr = netRules(b, rules)
  const [r, ms] = time(() => routeAll(b, { width: n => nr[n]?.trackWidth ?? rules.trackWidth, via: { d: rules.viaDia, drill: rules.viaDrill }, passes: 3 }))
  console.log(`  Alles verlegen    ${ms.toFixed(0).padStart(6)} ms  (${r.open} offen)`)
  // dieselbe Platine ohne Leiterbahnen und Vias: der Fall „Autorouter auf frisch platzierter Platine“
  const bare: Board = { ...b, tracks: [], vias: b.vias.filter(v => !v.net), arcs: [] } as Board
  const [r2, ms2] = time(() => routeAll(bare, { width: n => nr[n]?.trackWidth ?? rules.trackWidth, via: { d: rules.viaDia, drill: rules.viaDrill }, passes: 3 }))
  console.log(`  Neu verlegen      ${ms2.toFixed(0).padStart(6)} ms  (${r2.open} offen, ${r2.board.tracks.length} Bahnstücke)`)
  const [, ms3] = time(() => runDrc(r2.board))
  console.log(`  Regelprüfung neu  ${ms3.toFixed(0).padStart(6)} ms`)
}

const files = process.argv.slice(2)
if (!files.length) measure('Demo', importKicadPcb(demoKicadPcb(), 'Demo'))
for (const f of files) measure(basename(f), importBoard(basename(f), new Uint8Array(readFileSync(f))))
