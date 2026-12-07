// Echter Lauf mit Freerouting (nicht Teil von npm test):  npx tsx tests/freerouting.ts [Platinen ...]
// Nimmt die Verdrahtung weg, lässt neu verlegen und vergleicht die Regelprüfung mit dem Original. FREEROUTING=<Pfad zur CLI> stellt das Programm ein.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { basename, join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { importBoard } from '../src/core/importBoard'
import { demoKicadPcb } from '../src/core/demo'
import { exportDsn, importSes } from '../src/core/export/dsn'
import { refillZones } from '../src/core/edit/pour'
import { runDrc } from '../src/core/drc'
import { checkLayout } from '../src/core/edit/copper'

const x0 = (b: any) => { const r = exportDsn(b).rules; return { w: r.trackWidth, c: r.clearance, via: r.viaDia + '/' + r.viaDrill } }
const exe = process.env.FREEROUTING ?? '../BoardLab-Bibliothek/tools/freerouting-cli.exe'
if (!existsSync(exe)) { console.log('Freerouting nicht gefunden: ' + exe); process.exit(0) }
let failed = 0
const out = process.env.TEMP + '/boardlab-route'; mkdirSync(out, { recursive: true })
const args = process.argv.slice(2)
const files: [string, Uint8Array][] = args.length ? args.map(f => [basename(f), new Uint8Array(readFileSync(f))] as [string, Uint8Array]) : [['Demo.kicad_pcb', new TextEncoder().encode(demoKicadPcb())]]
for (const [name, data] of files) {
  const full = importBoard(name, data)
  const b = refillZones({ ...full, tracks: [], vias: [] }).board
  console.log('   Regeln', JSON.stringify({ ...x0(b) }))
  const before = checkLayout(b)
  const x = exportDsn(b, { keepWiring: false, pourAsPlane: true })
  const stem = join(out, name.replace(/\.[^.]+$/, ''))
  writeFileSync(stem + '.dsn', x.text)
  const t0 = Date.now()
  const r = spawnSync(exe, ['-de', stem + '.dsn', '-do', stem + '.ses', '-mp', '20', '-l', 'en'], { encoding: 'utf8', timeout: 15 * 60000 })
  const log = (r.stdout + r.stderr).split(/\r?\n/).filter(Boolean)
  writeFileSync(stem + '.log', log.join('\n'))
  console.log(`${name}: ${x.nets} Netze, ${x.pins} Pins, Lauf ${((Date.now() - t0) / 1000).toFixed(0)} s, exit ${r.status}`)
  console.log(log.filter(l => /WARN|ERROR|Exception|stage completed|finished/i.test(l)).slice(0, 25).map(l => '   ' + l.slice(0, 200)).join('\n'))
  if (!existsSync(stem + '.ses')) { console.log('   KEINE SES'); continue }
  const s = importSes(b, readFileSync(stem + '.ses', 'utf8'), { keepWiring: false })
  const rb = refillZones(s.board).board, after = checkLayout(rb)
  console.log('   Flächen: ' + (b.pours?.length ?? 0) + ', feste Füllungen: ' + b.zones.filter(z => z.pour === undefined).length + ', über Fläche: ' + x.planes.join(','))
  console.log(`   SES: ${s.tracks} Bahnen, ${s.vias} Vias, ${s.nets} Netze, fremd: ${s.unknownNets.join(',') || '-'}`)
  console.log(`   Luftlinien ${before.airwires.length} -> ${after.airwires.length}, Kollisionen ${after.clashes.length}, davon Kurzschluss ${after.clashes.filter(c => c.short).length}`)
  const kinds = (bb: any) => { const d = runDrc(bb, exportDsn(bb).rules), m: Record<string, number> = {}; for (const v of d.violations) m[v.kind + (v.severity === 'error' ? '!' : '')] = (m[v.kind + (v.severity === 'error' ? '!' : '')] ?? 0) + 1; return JSON.stringify(m) + ' offen ' + d.airwires.length }
  console.log('   DRC Original: ' + kinds(full)); console.log('   DRC verlegt:  ' + kinds(rb))
  const dd = runDrc(rb, exportDsn(rb).rules).violations.filter(v => v.severity === 'error' && !runDrc(full).violations.some(o => o.text === v.text)); console.log(dd.slice(0, 6).map(v => '     ' + v.kind + ': ' + v.text.slice(0, 170)).join(String.fromCharCode(10)))
  if (after.airwires.length || after.clashes.length || dd.length) { failed++; console.log('   FEHLER: offen/Kollision/neue Regelverstöße') }
}
console.log(failed ? `\n${failed} FEHLER` : '\nalle Platinen vollständig und regelgerecht verlegt')
process.exit(failed ? 1 : 0)
