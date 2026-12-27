// Beispielplatinen: Jede lässt sich öffnen, ist vollständig verlegt, ohne Regelfehler, und die Eckdaten in der Auswahl stimmen.
//   npx tsx tests/demos.ts
import './fixtures/heim'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { DEMOS, demoFile, demoImage, findDemo, readDemo } from '../src/core/demos'
import { demoKicadPcb } from '../src/core/demo'
import { runDrc } from '../src/core/drc'
import { checkLayout } from '../src/core/edit/copper'
import { untidy } from '../src/core/edit/route/neat'
import { importBoard } from '../src/core/importBoard'
import { layoutQuality } from '../src/core/quality/quality'
import { compareSchematicBoard } from '../src/core/schematic/compare'
import { Session } from '../src/mcp/session'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : '  FEHLER  '}${m}`); if (!c) failed++ }
const dir = join('src', 'renderer', 'public', 'demos'), de = (n: number) => String(Math.round(n * 2) / 2).replace('.', ',')
for (const d of DEMOS) {
  const own = d.id === 'motor', b = own ? importBoard('Demo.kicad_pcb', new TextEncoder().encode(demoKicadPcb())) : await readDemo(new Uint8Array(readFileSync(join(dir, demoFile(d.id)))))
  const bad = runDrc(b).violations.filter(v => v.severity === 'error'), w = b.bbox.maxX - b.bbox.minX, h = b.bbox.maxY - b.bbox.minY, q = layoutQuality(b).score ?? 0
  ok(!bad.length && !checkLayout(b).airwires.length, `${d.name}: vollständig verlegt, ohne Regelfehler ${bad.slice(0, 3).map(v => v.text).join(' | ')}`)
  const facts = `${de(w)} × ${de(h)} mm|${b.copperLayers.length}|${b.footprints.filter(f => f.ref).length}`
  ok(facts === `${d.size}|${d.layers}|${d.parts}`, `Eckdaten stimmen: ${facts}`)
  if (own) continue
  ok(q >= 80 && untidy(b).length <= 20, `Layoutnote ${q}, ${untidy(b).length} unsaubere Stellen`)
  ok((b.schematic?.symbols.length ?? 0) > 5 && !compareSchematicBoard(b).open, `Schaltplan dabei und gleich mit der Platine (${b.schematic?.symbols.length} Teile)`)
  ok(!/C:\\\\|Users|AK_/i.test(JSON.stringify(b)), 'keine Pfade oder Namen vom Rechner')
  ok(existsSync(join(dir, demoImage(d.id))) && statSync(join(dir, demoImage(d.id))).size < 200_000, 'Vorschaubild dabei')
}
ok(readdirSync(dir).every(f => DEMOS.some(d => f === demoFile(d.id) || f === demoImage(d.id))), 'nichts Überzähliges im Ordner')
ok(findDemo('demo') === DEMOS[0] && findDemo('Demo Industriesteuerung') === findDemo('demo:steuerung') && findDemo('demo sps') === findDemo('demo steuerung') && findDemo('demo quatsch') === null && findDemo('C:/demo.kicad_pcb') === '' && findDemo('demoboard.zip') === '', 'Namen werden erkannt, Dateien bleiben Dateien')
const s = new Session(); ok((s.openProject({ path: 'demo co2-wolke' }) as unknown as { name: string }).name === 'CO₂-Wolke' && !s.file, 'open_project öffnet sie, das Original bleibt geschützt')
try { s.openProject({ path: 'demo gibtsnicht' }); ok(false, 'unbekannter Name') } catch (e) { ok(/demo steuerung/.test((e as Error).message), 'unbekannter Name: Die Meldung nennt alle') }
console.log(failed ? `\n${failed} Fehler` : '\nalles in Ordnung'); process.exit(failed ? 1 : 0)
