// Automatische Sicherung im Browser: darf der 3D-Modellbibliothek nicht in die Quere kommen.
//   npx tsx tests/backup.ts
import { readFileSync } from 'node:fs'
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
const main = src('main/index.ts')
ok(/rename\(tmp, join\(dir, 'stand\.boardlab'\)\)/.test(main), 'Desktop: erst vollständig schreiben, dann umbenennen – nie eine halbe Sicherung')

console.log(failed ? `\n${failed} Fehler` : '\nSicherung: alles in Ordnung')
if (failed) process.exit(1)
