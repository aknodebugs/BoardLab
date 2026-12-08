// Automatische Sicherung im Browser: darf der 3D-Modellbibliothek nicht in die Quere kommen.
//   npx tsx tests/backup.ts
import { readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadProject, saveProject } from '../src/core/edit/project'
import { emptyBoard } from '../src/core/schematic/toBoard'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const src = (f: string) => readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'src', f), 'utf8')
const dbNames = (text: string) => [...text.matchAll(/indexedDB\.open\('([^']+)'/g)].map(m => m[1])

console.log('Sicherung')
const backupDb = dbNames(src('renderer/src/platform.ts')), modelDb = dbNames(src('renderer/src/modelLibrary.ts'))
ok(backupDb.length === 1 && modelDb.length >= 1 && !modelDb.includes(backupDb[0]), `eigene Datenbank für die Sicherung (${backupDb[0]}), getrennt von der Modellbibliothek (${modelDb[0]}) – gleiche Namen mit verschiedenen Tabellen legen sich gegenseitig lahm`)
const b = { ...emptyBoard('Sicherungstest'), edited: true }
const back = loadProject(saveProject(b))
ok(back.name === 'Sicherungstest' && back.copperLayers.join() === b.copperLayers.join() && back.edited === true, 'der gesicherte Text ist ein vollständiges Projekt und lässt sich wieder öffnen')
const store = src('main/backupStore.ts')
ok(/rename\(tmp, join\(dir, f \+ '\.boardlab'\)\)/.test(store), 'Desktop: erst vollständig schreiben, dann umbenennen – nie eine halbe Sicherung')

console.log('Tutorial: eigener Platz für das geparkte Projekt')
{
  const { writeBackup, readBackup, clearBackup, slotOf } = await import('../src/main/backupStore')
  const dir = await mkdtemp(join(tmpdir(), 'boardlab-sicherung-'))
  try {
    await writeBackup(dir, 'parked', 'Mein Projekt', 'GEPARKT')
    await writeBackup(dir, 'last', 'Demo', 'DEMO')
    await writeBackup(dir, 'last', 'Demo', 'DEMO2')        // Auto-Sicherung schreibt weiter in 'last'
    ok((await readBackup(dir, 'parked'))?.text === 'GEPARKT', 'Auto-Sicherung (Platz „last“) überschreibt das geparkte Projekt nicht')
    await clearBackup(dir, 'last')                          // Speichern der Demo
    ok((await readBackup(dir, 'last')) === null && (await readBackup(dir, 'parked'))?.name === 'Mein Projekt', 'Speichern (Löschen von „last“) lässt das geparkte Projekt stehen')
    ok(slotOf(undefined) === 'last' && slotOf('x') === 'last' && slotOf('parked') === 'parked', 'unbekannter Platz → „last“ (ältere Aufrufe ohne Platz)')
    await clearBackup(dir, 'parked')
    ok((await readBackup(dir, 'parked')) === null, 'geparktes Projekt lässt sich einzeln löschen')
  } finally { await rm(dir, { recursive: true, force: true }) }
  const app = src('renderer/src/App.tsx')
  ok(/backupWrite\(own\.name, saveProject\(own\), 'parked'\)/.test(app), 'Tutorial-Start sichert das ungespeicherte Projekt in den Platz „parked“')
  ok(/const backupDirty = dirty && !onTourDemo/.test(app) && /dirtyBoard\.current = backupDirty \?/.test(app), 'während des Tutorials sichert die Auto-Sicherung die Demo nicht')
  ok(/st\?\.parked\) void backupWrite\(st\.board\.name, saveProject\(st\.board\), 'parked'\)/.test(app) && /st\?\.parked\) await backupWriteStrict\(st\.board\.name, saveProject\(st\.board\), 'parked'\)/.test(app), 'Schließen und Update-Neustart sichern das geparkte Projekt')
  ok(/backupRead\('parked'\)\.then\(setParked\)/.test(app) && /onClick=\{restoreParked\}/.test(app), 'der nächste Start bietet das geparkte Projekt zum Wiederherstellen an')
  ok(/else void backupClear\(\)\r?\n/.test(app), 'Speichern löscht nur „last“ (backupClear ohne Platz)')
  const plat = src('renderer/src/platform.ts')
  ok(/s\.put\([^\n]*, slot\)\)/.test(plat), 'Browser: eigener Schlüssel je Platz in der Sicherungsdatenbank')
}

console.log(failed ? `\n${failed} Fehler` : '\nSicherung: alles in Ordnung')
if (failed) process.exit(1)
