// Schaltung aus einer echten Platine ableiten und simulieren:
//   npx tsx tests/circuit-board.ts <datei> [pin=REF.PAD:high|low|pwm@f@duty ...] [last=NETZ:Ohm ...] [quelle=NETZ:Volt ...] [taster=REF ...]
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { importBoard } from '../src/core/importBoard'
import { importKicadPcb } from '../src/core/kicad/importPcb'
import { demoKicadPcb } from '../src/core/demo'
import { classify } from '../src/core/packages'
import { emptyConfig, simulateBoard, parseOhm, parseFarad } from '../src/core/circuit/build'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FAIL '} ${m}`); if (!c) failed++ }
ok(parseOhm('10k') === 1e4 && parseOhm('4k7') === 4700 && parseOhm('100R') === 100 && parseOhm('330') === 330 && parseOhm('1M') === 1e6 && Math.abs(parseOhm('10mΩ 2W')! - 0.01) < 1e-12 && parseOhm('0R1') === 0.1, 'Widerstandswerte lesen (10k, 4k7, 100R, 330, 1M, 10mΩ, 0R1)')
ok(Math.abs(parseFarad('100nF')! - 1e-7) < 1e-15 && Math.abs(parseFarad('470µF 25V')! - 4.7e-4) < 1e-12 && Math.abs(parseFarad('4u7')! - 4.7e-6) < 1e-14 && Math.abs(parseFarad('22pF')! - 2.2e-11) < 1e-18, 'Kondensatorwerte lesen (100nF, 470µF, 4u7, 22pF)')

const args = process.argv.slice(2)
const file = args.find(a => !a.includes('='))
const board = file ? importBoard(basename(file), new Uint8Array(readFileSync(file))) : importKicadPcb(demoKicadPcb(), 'Demo')
const pkgs = new Map(board.footprints.map(f => [f.ref, classify(f)]))
const cfg = emptyConfig()
for (const a of args) {
  const [k, v] = a.split('=')
  if (k === 'pin') { const [key, m] = v.split(':'); const [mode, f, d] = m.split('@'); cfg.pins[key] = { mode: mode as 'high', f: +(f ?? 1000), duty: +(d ?? 0.5) } }
  if (k === 'last') { const [n, o] = v.split(':'); cfg.ext[n] = { role: 'load', value: +o } }
  if (k === 'quelle') { const [n, o] = v.split(':'); cfg.ext[n] = { role: 'source', value: +o } }
  if (k === 'taster') cfg.closed[v] = true
  if (k === 'drehen') cfg.flip[v] = true
}
const sim = simulateBoard(board, pkgs, {}, cfg)
const { built, result } = sim
console.log(`\n=== ${board.name}: ${built.circuit.nodes.length} Knoten, ${built.circuit.elems.length} Elemente, Fenster ${(sim.duration * 1e3).toFixed(1)} ms, ${result.ms} ms Rechenzeit, nicht konvergiert: ${result.failed}`)
for (const w of built.warnings) console.log('  Hinweis:', w)
console.log('  Bauteile:')
for (const p of built.parts) if (!/Widerstand|Kondensator/.test(p.model) || p.status !== 'ok') console.log(`    ${p.ref.padEnd(5)} ${p.status.padEnd(8)} ${p.model}${p.pins ? ' · ' + p.pins : ''}${p.note ? ' · ' + p.note : ''}`)
console.log(`    … dazu ${built.parts.filter(p => /Widerstand|Kondensator/.test(p.model) && p.status === 'ok').length} Widerstände/Kondensatoren`)
console.log('  Anschlüsse:', built.ext.map(e => `${e.net} (${e.refs.join(',')}): ${e.applied.role === 'none' ? 'offen' : e.applied.role === 'source' ? `Quelle ${e.applied.value} V` : `Last ${e.applied.value} Ω`}${e.suggested ? ' [Vorschlag]' : ''}`).join(' · '))
console.log('  Pins:', built.pins.map(p => `${p.key}→${p.net}`).join(' '))
console.log('  Taster:', built.switches.join(' ') || '–')
const last = result.t.length - 1
const avg = (a: Float32Array) => { let s = 0; for (let k = 0; k < a.length; k++) s += a[k]; return s / a.length }
console.log('  Netzspannungen (Mittel / Ende):')
for (const [name, node] of built.netNode) if (!name.startsWith('~')) console.log(`    ${name.padEnd(10)} ${avg(result.v[node]).toFixed(3).padStart(8)} V  ${result.v[node][last].toFixed(3).padStart(8)} V`)
console.log('  Verlustleistung:', Object.entries(sim.power).sort((a, b) => b[1] - a[1]).slice(0, 14).map(([r, p]) => `${r} ${p >= 0.1 ? p.toFixed(2) + ' W' : (p * 1e3).toFixed(1) + ' mW'}`).join(' · '))
ok(result.failed === 0, 'alle Zeitschritte konvergiert')
ok([...built.netNode.values()].every(n => Number.isFinite(result.v[n][last])), 'alle Spannungen endlich')
console.log(failed ? `\n${failed} Test(s) fehlgeschlagen` : '\nAlle Tests bestanden')
process.exit(failed ? 1 : 0)
